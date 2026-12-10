import type { RouteKey } from '@boardapp/shared/api';
import { itemKey } from '@boardapp/shared/keys';
import type { Context } from 'hono';
import type { AppEnv, Env } from './env';
import { GitHub } from './github';
import { DOCS } from './gql-docs';
import { commentEvents, notify, type ItemFacts, type NotifyEvent, type NotifyOptions } from './notify';
import { loadRules } from './notify-rules';
import { toKeyRepos, type RepoRow, type SpaceRow } from './space';

/**
 * Notifications for changes made directly on github.com.
 *
 * The changes poll (poll mode, any open tab) and GitHub webhooks (webhook mode) hand over the issues that changed.
 * After the response, one GraphQL call reads their timelines since the space's watermark: assignments, labels,
 * closes and reopens, title renames, comments (and the @mentions in them) and Project status changes. Each event
 * goes through notify(), so space rules, personal settings, push, email, folding and access checks all apply.
 *
 * Exactly once: an event is claimed by inserting its node id into github_events_seen (insert or ignore); only the
 * request whose insert went through sends it. Events the app or MCP made (recorded in app_writes before the write
 * goes to GitHub) already notified and are skipped. Each check stays small: GH_MAX_ISSUES issues, GH_MAX_NOTIFY
 * notifying events and GH_BUDGET outgoing requests; whatever is left waits for the next check (pending issues).
 */

/** Issues read per check (one GraphQL call). */
export const GH_MAX_ISSUES = 20;
/** Timeline events that may notify per check. */
export const GH_MAX_NOTIFY = 5;
/** Timeline events handled per check (notified or skipped). */
export const GH_MAX_EVENTS = 40;
/** Outgoing requests (access checks, pushes, emails) shared by one check's notifications. */
export const GH_BUDGET = 25;
/** Each check re-reads this much before the watermark (GitHub indexing lag); seen events are not sent again. */
export const OVERLAP_MS = 5 * 60_000;
/** A space's first check looks back this far. */
export const FIRST_LOOKBACK_MS = 10 * 60_000;
/** An app write and a timeline event of the same person, item and kind this close together are the same change. */
export const APP_WRITE_WINDOW_MS = 3 * 60_000;
/** Issues kept for the next check. */
export const MAX_PENDING = 50;

/** Kinds of app writes, matched against timeline events. `state` covers status moves, closes and reopens. */
export type WriteKind = 'assign' | 'label' | 'state' | 'title' | 'comment' | '*';
export interface AppWrite {
	/** Issue node id, or `space:<sid>` for space-wide changes (status remaps, sprint completion, merges). */
	issueId: string;
	kind: WriteKind;
}

const lc = (s: string) => s.toLowerCase();

/** Record writes the app is about to make (or just made), one D1 batch. Never throws. */
export async function recordAppWrites(env: Env, actor: string, writes: AppWrite[], now = Date.now()): Promise<void> {
	const seen = new Set<string>();
	const list = writes.filter((w) => {
		const k = `${w.issueId}|${w.kind}`;
		if (!w.issueId || w.issueId.length > 100 || seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	if (!list.length || !actor) return;
	const at = new Date(now).toISOString();
	try {
		await env.DB.batch(
			list.slice(0, 50).map((w) => env.DB.prepare('insert into app_writes (issue_node_id, actor_login, kind, at) values (?1, ?2, ?3, ?4)').bind(w.issueId, lc(actor).slice(0, 39), w.kind, at))
		);
	} catch (e) {
		console.warn('app write record failed', String(e));
	}
}

type Body = Record<string, unknown>;
const isObj = (v: unknown): v is Body => !!v && typeof v === 'object';

/**
 * What a route is about to change on GitHub that the timeline would show (called before the handler runs, so a
 * poll racing the write still sees the record). Routes that make none of these changes return [].
 */
export function appWritesBefore(key: RouteKey, params: Record<string, string>, body: unknown): AppWrite[] {
	const b: Body = isObj(body) ? body : {};
	const iid = params.iid;
	switch (key) {
		case 'PATCH /items/:iid': {
			const out: AppWrite[] = [];
			if (b.title !== undefined) out.push({ issueId: iid!, kind: 'title' });
			if (b.assignees !== undefined) out.push({ issueId: iid!, kind: 'assign' });
			if (b.labels !== undefined) out.push({ issueId: iid!, kind: 'label' });
			return out;
		}
		case 'PATCH /items/:iid/fields':
			// A status move can close or reopen the issue and, with transition rules, comment and assign.
			return b.field === 'status' ? [{ issueId: iid!, kind: '*' }] : [];
		case 'POST /items/:iid/rank':
			return b.statusOptionId ? [{ issueId: iid!, kind: '*' }] : [];
		case 'POST /items/:iid/close':
		case 'POST /items/:iid/transfer':
			return [{ issueId: iid!, kind: '*' }];
		case 'POST /items/:iid/comments':
			return [{ issueId: iid!, kind: 'comment' }];
		case 'POST /batch': {
			const ops = Array.isArray(b.ops) ? (b.ops as Body[]) : [];
			return ops.flatMap((op): AppWrite[] => {
				const id = typeof op.itemId === 'string' ? op.itemId : '';
				if (op.op === 'field') return isObj(op.write) && op.write.field === 'status' ? [{ issueId: id, kind: '*' }] : [];
				if (op.op === 'labels') return [{ issueId: id, kind: 'label' }];
				if (op.op === 'assignees') return [{ issueId: id, kind: 'assign' }];
				if (op.op === 'transfer') return [{ issueId: id, kind: '*' }];
				return [];
			});
		}
		case 'PUT /spaces/:sid/statuses':
			return isObj(b.moves) && Object.keys(b.moves).length ? [{ issueId: `space:${params.sid}`, kind: 'state' }] : [];
		case 'POST /spaces/:sid/sprints/:spid/complete':
		case 'POST /spaces/:sid/merge':
			return [{ issueId: `space:${params.sid}`, kind: '*' }];
		default:
			return [];
	}
}

/** Writes known only from the answer (a new item's id). */
export function appWritesAfter(key: RouteKey, out: unknown): AppWrite[] {
	if (key === 'POST /spaces/:sid/items' && isObj(out) && typeof out.id === 'string') return [{ issueId: out.id, kind: '*' }];
	return [];
}

/* ---------------- timeline ---------------- */

export interface TimelineEvent {
	__typename: string;
	id?: string;
	createdAt?: string;
	actor?: { login?: string } | null;
	author?: { login?: string } | null;
	assignee?: { login?: string } | null;
	label?: { name?: string } | null;
	stateReason?: string | null;
	previousTitle?: string;
	currentTitle?: string;
	body?: string;
	status?: string | null;
	previousStatus?: string | null;
	wasAutomated?: boolean;
	project?: { id?: string } | null;
}

export interface TimelineIssue {
	id?: string;
	number?: number;
	title?: string;
	author?: { login?: string } | null;
	assignees?: { nodes: ({ login?: string } | null)[] };
	repository?: { id?: string };
	projectItems?: { nodes: ({ project?: { id?: string } | null } | null)[] };
	timelineItems?: { pageInfo?: { hasNextPage?: boolean }; nodes: (TimelineEvent | null)[] };
}

/** The write kind a timeline event matches, or null for events this feature ignores. */
export function eventWriteKind(t: string): Exclude<WriteKind, '*'> | null {
	switch (t) {
		case 'AssignedEvent':
		case 'UnassignedEvent':
			return 'assign';
		case 'LabeledEvent':
		case 'UnlabeledEvent':
			return 'label';
		case 'ClosedEvent':
		case 'ReopenedEvent':
		case 'ProjectV2ItemStatusChangedEvent':
			return 'state';
		case 'RenamedTitleEvent':
			return 'title';
		case 'IssueComment':
			return 'comment';
		default:
			return null;
	}
}

export const actorOf = (e: TimelineEvent): string => (e.__typename === 'IssueComment' ? e.author?.login : e.actor?.login) ?? '';

/** GitHub's own Project workflows (set Done on close, close on Done): side effects of another change. */
const AUTOMATION_BOTS = new Set(['github-project-automation', 'github-project-automation[bot]']);

/** Notification events for one timeline event (empty when it says nothing worth sending). */
export function eventsFor(f: ItemFacts & { title: string }, e: TimelineEvent, projectId: string): NotifyEvent[] {
	const actor = actorOf(e);
	const base = { spaceId: f.spaceId, spaceKey: f.spaceKey, issueId: f.issueId, issueKey: f.key, number: f.number, actor, assignees: f.assignees, author: f.author ?? null, fromGithub: true };
	const title = f.title;
	switch (e.__typename) {
		case 'AssignedEvent':
			return e.assignee?.login ? [{ ...base, kind: 'assigned', targets: [e.assignee.login], summary: `assigned you ${f.key}: ${title}` }] : [];
		case 'UnassignedEvent':
			return e.assignee?.login ? [{ ...base, kind: 'unassigned', targets: [e.assignee.login], summary: `took you off ${f.key}: ${title}` }] : [];
		case 'LabeledEvent':
			return e.label?.name ? [{ ...base, kind: 'labeled', summary: `added the label ${e.label.name} to ${f.key}` }] : [];
		case 'UnlabeledEvent':
			return e.label?.name ? [{ ...base, kind: 'labeled', summary: `removed the label ${e.label.name} from ${f.key}` }] : [];
		case 'ClosedEvent':
			return [{ ...base, kind: 'status_changed', summary: e.stateReason === 'NOT_PLANNED' ? `closed ${f.key} as not planned` : `closed ${f.key}` }];
		case 'ReopenedEvent':
			return [{ ...base, kind: 'status_changed', summary: `reopened ${f.key}` }];
		case 'RenamedTitleEvent':
			return [{ ...base, kind: 'renamed', summary: `renamed ${f.key} to ${(e.currentTitle ?? title).slice(0, 200)}` }];
		case 'IssueComment':
			return commentEvents(f, actor, e.body ?? '').map((x) => ({ ...x, fromGithub: true }));
		case 'ProjectV2ItemStatusChangedEvent':
			if (e.project?.id !== projectId || e.wasAutomated) return [];
			return [{ ...base, kind: 'status_changed', summary: `moved ${f.key} to ${e.status || 'no status'}` }];
		default:
			return [];
	}
}

/* ---------------- the check ---------------- */

export interface GithubCheckResult {
	/** Events claimed and sent through notify(). */
	notified: string[];
	/** Events claimed but not sent (made in the app, by a bot, toggle off, nothing to say). */
	skipped: string[];
	/** Issue ids left for the next check. */
	pending: string[];
	/** Not run: the space turned the feature off. */
	off?: boolean;
}

export interface GithubCheckOptions extends Pick<NotifyOptions, 'push' | 'access'> {
	now?: number;
	budget?: number;
}

interface StateRow {
	watermark: string;
	pending: string;
}

function parseIds(json: string | null | undefined): string[] {
	try {
		const v = JSON.parse(json ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_PENDING) : [];
	} catch {
		return [];
	}
}

const placeholders = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `?${i + from}`).join(', ');

/**
 * Read the timelines of `issueIds` (plus the space's pending ones) and notify about github.com changes, once.
 * `token`: the GitHub token to read with (the polling person's, or the webhook automation person's).
 */
export async function checkGithubChanges(env: Env, token: string, space: { row: SpaceRow; repos: RepoRow[] }, issueIds: string[], opts: GithubCheckOptions = {}): Promise<GithubCheckResult> {
	const now = opts.now ?? Date.now();
	const nowIso = new Date(now).toISOString();
	const sid = space.row.id;
	const out: GithubCheckResult = { notified: [], skipped: [], pending: [] };
	const rules = await loadRules(env, sid);
	if (!rules.githubChanges) {
		// Off: nothing is read, and turning it back on starts from the last check made while off (the watermark is set
		// one overlap ahead, so the next read begins at this moment, not a few minutes before it).
		if (!issueIds.length) return { ...out, off: true };
		await env.DB.prepare(
			`insert into github_sync_state (space_id, watermark, pending, updated_at) values (?1, ?2, '[]', ?3)
			 on conflict (space_id) do update set watermark = excluded.watermark, pending = '[]', updated_at = excluded.updated_at`
		)
			.bind(sid, new Date(now + OVERLAP_MS).toISOString(), nowIso)
			.run();
		return { ...out, off: true };
	}
	const state = await env.DB.prepare('select watermark, pending from github_sync_state where space_id = ?1').bind(sid).first<StateRow>();
	const watermark = state ? Date.parse(state.watermark) : now - FIRST_LOOKBACK_MS + OVERLAP_MS;
	const all = [...new Set([...parseIds(state?.pending), ...issueIds])];
	if (!all.length) return out;
	const ids = all.slice(0, GH_MAX_ISSUES);
	const pending = new Set(all.slice(GH_MAX_ISSUES));
	const since = new Date(watermark - OVERLAP_MS).toISOString();

	const d = await new GitHub(token).graphql<{ nodes: (TimelineIssue | null)[] }>(DOCS.GithubTimeline, { ids, since }, { allowPartial: true });
	const keyRepos = toKeyRepos(space.repos);
	const pid = space.row.project_node_id;
	type Cand = { e: TimelineEvent & { id: string; createdAt: string }; f: ItemFacts & { title: string } };
	const cands: Cand[] = [];
	/** Oldest "last event read" of an issue with more events than one read returns: the watermark stops there. */
	let truncatedAt: string | null = null;
	for (const n of d.nodes ?? []) {
		if (!n?.id || !n.number || !n.repository?.id) continue;
		// Only items of this space's Project (the poll reads every issue of the linked repos).
		if (!(n.projectItems?.nodes ?? []).some((p) => p?.project?.id === pid)) continue;
		const f = {
			spaceId: sid,
			spaceKey: space.row.key,
			issueId: n.id,
			key: itemKey(space.row.key, keyRepos, n.repository.id, n.number),
			number: n.number,
			title: n.title ?? '',
			assignees: (n.assignees?.nodes ?? []).map((a) => a?.login ?? '').filter(Boolean),
			author: n.author?.login ?? null
		};
		const tl = (n.timelineItems?.nodes ?? []).filter((e): e is TimelineEvent => !!e);
		if (n.timelineItems?.pageInfo?.hasNextPage) {
			pending.add(n.id);
			const last = tl[tl.length - 1]?.createdAt;
			if (last && (!truncatedAt || last < truncatedAt)) truncatedAt = last;
		}
		for (const e of tl) {
			if (!e.id || !e.createdAt || !eventWriteKind(e.__typename)) continue;
			if (Date.parse(e.createdAt) < Date.parse(since)) continue;
			cands.push({ e: e as Cand['e'], f });
		}
	}
	cands.sort((a, b) => a.e.createdAt.localeCompare(b.e.createdAt));

	// Already handled (another tab, an earlier check, the webhook): one D1 read.
	const seen = new Set<string>();
	for (let i = 0; i < cands.length; i += 90) {
		const chunk = cands.slice(i, i + 90).map((c) => c.e.id);
		const r = await env.DB.prepare(`select event_id from github_events_seen where event_id in (${placeholders(chunk.length)})`).bind(...chunk).all<{ event_id: string }>();
		for (const x of r.results) seen.add(x.event_id);
	}
	const fresh = cands.filter((c) => !seen.has(c.e.id));

	// The app's own writes around these events: one D1 read.
	const writes: { issue_node_id: string; actor_login: string; kind: string; at: string }[] = [];
	if (fresh.length) {
		const issues = [...new Set(fresh.map((c) => c.f.issueId)), `space:${sid}`];
		const from = new Date(Date.parse(fresh[0]!.e.createdAt) - APP_WRITE_WINDOW_MS).toISOString();
		const to = new Date(Date.parse(fresh[fresh.length - 1]!.e.createdAt) + APP_WRITE_WINDOW_MS).toISOString();
		const r = await env.DB.prepare(`select issue_node_id, actor_login, kind, at from app_writes where at >= ?1 and at <= ?2 and issue_node_id in (${placeholders(issues.length, 3)})`)
			.bind(from, to, ...issues)
			.all<{ issue_node_id: string; actor_login: string; kind: string; at: string }>();
		writes.push(...r.results);
	}
	const madeInApp = (c: Cand): boolean => {
		const actor = lc(actorOf(c.e));
		const kind = eventWriteKind(c.e.__typename);
		const t = Date.parse(c.e.createdAt);
		return writes.some(
			(w) =>
				(w.issue_node_id === c.f.issueId || w.issue_node_id === `space:${sid}`) &&
				w.actor_login === actor &&
				(w.kind === '*' || w.kind === kind) &&
				Math.abs(Date.parse(w.at) - t) <= APP_WRITE_WINDOW_MS
		);
	};

	const budget = { left: opts.budget ?? GH_BUDGET };
	let sent = 0;
	let cutoff: string | null = null;
	for (const [i, c] of fresh.entries()) {
		const actor = actorOf(c.e);
		const skip = !actor || AUTOMATION_BOTS.has(lc(actor)) || madeInApp(c);
		const evs = skip ? [] : eventsFor(c.f, c.e, pid);
		// Caps: stop before an event that would notify once the per-check limits are used up.
		if (i >= GH_MAX_EVENTS || (evs.length && (sent >= GH_MAX_NOTIFY || budget.left < 3))) {
			cutoff = c.e.createdAt;
			for (const rest of fresh.slice(i)) pending.add(rest.f.issueId);
			break;
		}
		const claim = await env.DB.prepare('insert or ignore into github_events_seen (event_id, space_id, outcome, at) values (?1, ?2, ?3, ?4)')
			.bind(c.e.id, sid, evs.length ? 'notified' : 'skipped', nowIso)
			.run();
		if (!claim.meta.changes) continue; // another check got here first
		if (!evs.length) {
			out.skipped.push(c.e.id);
			continue;
		}
		sent++;
		out.notified.push(c.e.id);
		for (const ev of evs) await notify(env, ev, { now, push: opts.push, access: opts.access, budget }).catch((e) => console.warn('github notify failed', String(e)));
	}

	// The watermark never passes an event that is still waiting; pending issues are read again next time.
	const stop = [cutoff, truncatedAt].filter((x): x is string => !!x).sort()[0];
	const next = stop ? Math.min(now, Math.max(watermark, Date.parse(stop))) : Math.max(watermark, now);
	out.pending = [...pending].slice(0, MAX_PENDING);
	await env.DB.prepare(
		`insert into github_sync_state (space_id, watermark, pending, updated_at) values (?1, ?2, ?3, ?4)
		 on conflict (space_id) do update set watermark = max(github_sync_state.watermark, excluded.watermark), pending = excluded.pending, updated_at = excluded.updated_at`
	)
		.bind(sid, new Date(next).toISOString(), JSON.stringify(out.pending), nowIso)
		.run();
	return out;
}

/** Run a check after the response (waitUntil); never fails the request. */
export function checkGithubLater(c: Context<AppEnv>, token: string, space: { row: SpaceRow; repos: RepoRow[] }, issueIds: string[]): void {
	const p = checkGithubChanges(c.env, token, space, issueIds).catch((e) => console.warn('github check failed', String(e)));
	try {
		c.executionCtx.waitUntil(p);
	} catch {
		/* no execution context (unit tests): the promise still runs */
	}
}

/** Webhook mode: remember issues for a later check when no token can read them now. */
export async function addPending(env: Env, spaceId: string, issueIds: string[], now = Date.now()): Promise<void> {
	const r = await env.DB.prepare('select pending from github_sync_state where space_id = ?1').bind(spaceId).first<{ pending: string }>();
	const list = [...new Set([...parseIds(r?.pending), ...issueIds])].slice(-MAX_PENDING);
	const iso = new Date(now).toISOString();
	await env.DB.prepare(
		`insert into github_sync_state (space_id, watermark, pending, updated_at) values (?1, ?2, ?3, ?4)
		 on conflict (space_id) do update set pending = excluded.pending, updated_at = excluded.updated_at`
	)
		.bind(spaceId, new Date(now - FIRST_LOOKBACK_MS + OVERLAP_MS).toISOString(), JSON.stringify(list), iso)
		.run();
}
