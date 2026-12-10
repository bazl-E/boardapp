/**
 * Development automation (space settings, Automation): pull request rules and smart commits.
 *
 * - "Pull request opened: move to <status>" and "pull request merged: move to <status>" (config.automation),
 *   for issues the PR closes ("Fixes #12", "closes acme/web#12" in its title or body).
 * - Smart commits (config.smartCommits) from push webhooks: `APP-12 #comment Looks good`, `APP-12 #done`,
 *   `APP-12 #in-progress` (any status, by its name in lower case with dashes).
 *
 * Webhook deliveries have no signed-in user. They act ONLY when a space admin turned on "Run automation from
 * GitHub events as me" (D1 `automation_consent`), and then only with that person's own live session, after
 * checking they can still write to the repo. Every automated change leaves a comment on the issue, and every
 * action or skip is written to the automation log shown on the Automation screen. Poll-mode rules run in the
 * viewer's own session, for viewers with write access.
 */
import { parseKey } from '@boardapp/shared/keys';
import type { AutomationState } from '@boardapp/shared/api';
import type { StatusOption } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import type { AppEnv, Env, Session } from './env';
import { loadSessionById, SESSION_DAYS } from './session';
import { categoryOf, loadSpace, projectItemOf, statuses, toItem, type SpaceCtx } from './space';
import { DOCS } from './gql-docs';
import { settleStatus, writeField } from './handlers/items';
import { transitionError } from './workflowGuard';
import { loadRules, runRules } from './automation-rules';
import { recordAppWrites } from './github-notify';

/* ---------- pure parsing ---------- */

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+((?:[\w.-]+\/[\w.-]+)?#\d+)/gi;

/** Issues a PR says it closes: `{ repo: 'owner/name' | null, number }` (null repo = the PR's own repo). */
export function closingRefs(text: string): { repo: string | null; number: number }[] {
	const out = new Map<string, { repo: string | null; number: number }>();
	for (const m of text.matchAll(CLOSING)) {
		const [repo, n] = m[1]!.includes('#') ? m[1]!.split('#') : [null, m[1]];
		const r = { repo: repo ? repo : null, number: Number(n) };
		out.set(`${r.repo ?? ''}#${r.number}`, r);
	}
	return [...out.values()];
}

/** A status name as a smart commit command: "In Progress" is `in-progress`. */
export const statusSlug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export interface SmartCommit {
	key: string;
	comment?: string;
	statusSlug?: string;
}

/** How much of a commit message smart commits read (CPU bound on hostile messages). */
export const MAX_SMART_COMMIT_CHARS = 8000;
export const MAX_SMART_COMMIT_LINE = 1000;

/** Smart commit commands in a commit message for this space key. One entry per key mentioned with a command. */
export function parseSmartCommits(message: string, spaceKey: string): SmartCommit[] {
	const out: SmartCommit[] = [];
	const keyRe = new RegExp(`\\b(${spaceKey}-(?:[A-Za-z0-9._-]+-)?\\d+)\\b`, 'gi');
	// The key pattern backtracks quadratically on long runs like "APP-APP-APP-...": a pushed commit message is
	// untrusted, so only its start is read (smart commit commands sit in the first lines), each line capped too.
	for (const line of message.slice(0, MAX_SMART_COMMIT_CHARS).split('\n').slice(0, 50).map((l) => l.slice(0, MAX_SMART_COMMIT_LINE))) {
		const keys = [...line.matchAll(keyRe)].map((m) => m[1]!.toUpperCase());
		if (!keys.length) continue;
		const cmds = [...line.matchAll(/#([a-z][a-z0-9-]*)(?:\s+((?:(?!#[a-z]).)*))?/gi)];
		for (const key of keys) {
			const sc: SmartCommit = { key };
			for (const c of cmds) {
				const word = c[1]!.toLowerCase();
				if (word === 'comment') {
					const text = (c[2] ?? '').trim();
					if (text) sc.comment = text;
				} else if (word !== 'time') sc.statusSlug = word;
			}
			if (sc.comment || sc.statusSlug) out.push(sc);
		}
	}
	return out;
}

export function statusForSlug(list: StatusOption[], slug: string): StatusOption | undefined {
	return list.find((o) => statusSlug(o.name) === slug);
}

/* ---------- consent, actor session and log ---------- */

/** Newest automation log entries kept per space. */
export const AUTOMATION_LOG_KEEP = 50;

/** Record what automation did or skipped (best effort: the log never breaks automation). */
export async function logAutomation(env: Env, spaceId: string, event: string, outcome: 'done' | 'skipped', detail: string): Promise<void> {
	try {
		await env.DB.batch([
			env.DB.prepare('insert into automation_log (space_id, at, event, outcome, detail) values (?1, ?2, ?3, ?4, ?5)').bind(
				spaceId,
				new Date().toISOString(),
				event.slice(0, 120),
				outcome,
				detail.slice(0, 300)
			),
			env.DB.prepare('delete from automation_log where space_id = ?1 and id not in (select id from automation_log where space_id = ?1 order by id desc limit ?2)').bind(
				spaceId,
				AUTOMATION_LOG_KEEP
			)
		]);
	} catch (e) {
		console.warn('automation log failed', String(e));
	}
}

export interface Consent {
	userId: string;
	login: string;
	consentedAt: string;
}

export async function readConsent(env: Env, spaceId: string): Promise<Consent | null> {
	const r = await env.DB.prepare('select user_id, login, consented_at from automation_consent where space_id = ?1')
		.bind(spaceId)
		.first<{ user_id: string; login: string; consented_at: string }>();
	return r ? { userId: r.user_id, login: r.login, consentedAt: r.consented_at } : null;
}

export async function automationState(env: Env, spaceId: string): Promise<AutomationState> {
	const consent = await readConsent(env, spaceId);
	const log = await env.DB.prepare('select at, event, outcome, detail from automation_log where space_id = ?1 order by id desc limit 20')
		.bind(spaceId)
		.all<{ at: string; event: string; outcome: 'done' | 'skipped'; detail: string }>();
	return { actor: consent ? { login: consent.login, consentedAt: consent.consentedAt } : null, log: log.results };
}

export type ActorResult = { off: true } | { skip: string; consent: Consent } | { session: Session; consent: Consent };

/**
 * The session webhook automation may act with: a live session (not revoked, inside the idle and absolute
 * limits, token refreshed when needed) of the ONE person who consented on the Automation screen.
 * `off`: nobody consented (automation from GitHub events does nothing). `skip`: consent exists but no usable
 * session. Never anyone else's token, whoever created the space.
 */
export async function actorSession(env: Env, spaceId: string): Promise<ActorResult> {
	const consent = await readConsent(env, spaceId);
	if (!consent) return { off: true };
	const now = Date.now();
	const rows = await env.DB.prepare(
		`select id from sessions where user_id = ?1 and revoked_at is null and expires_at > ?2 and created_at > ?3
		  order by last_seen_at desc limit 3`
	)
		.bind(consent.userId, new Date(now).toISOString(), new Date(now - SESSION_DAYS * 86400_000).toISOString())
		.all<{ id: string }>();
	for (const r of rows.results) {
		const session = await loadSessionById(env, r.id);
		if (session) return { session, consent };
	}
	return { skip: `no active session for ${consent.login}`, consent };
}

const WRITE_PERMS = new Set(['WRITE', 'MAINTAIN', 'ADMIN']);

/** Does this session (still) have write access to the repo, and can it update the Project? */
export function canWriteRepo(s: SpaceCtx, repoFullName: string): boolean {
	if (!s.project.viewerCanUpdate) return false;
	const r = s.project.repositories.nodes.find((x) => x.nameWithOwner.toLowerCase() === repoFullName.toLowerCase());
	return !!r && WRITE_PERMS.has(String(r.viewerPermission ?? ''));
}

/* ---------- acting ---------- */

/**
 * Move issues to a status: skips items already there, items that would move backwards out of done when
 * `forwardOnly`, moves the workflow does not allow, and repos the acting session cannot write to.
 * With `note`, each moved issue gets a comment saying so ("Moved by automation (PR #12 merged)"), so the
 * change is visible on GitHub. Returns the issue ids moved.
 */
export async function moveIssues(s: SpaceCtx, issueIds: string[], statusId: string, forwardOnly = true, note?: string): Promise<string[]> {
	if (!statuses(s).some((o) => o.id === statusId)) return [];
	const moved: string[] = [];
	for (const id of issueIds) {
		const issue = s.issues[id];
		const pi = issue ? projectItemOf(s, issue) : null;
		if (!issue || !pi) continue;
		if (!canWriteRepo(s, issue.repository.nameWithOwner)) continue;
		const item = toItem(s.config, s.keyRepos, issue, pi);
		if (item.statusId === statusId) continue;
		if (forwardOnly && categoryOf(s, item.statusId) === 'done') continue;
		if (transitionError(s, item.type, item.statusId, statusId)) continue;
		const change = await writeField(s, issue, pi, { field: 'status', value: statusId });
		await settleStatus(s, id, statusId, !!change);
		if (note) await s.github.rest('POST', `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}/comments`, { body: note });
		moved.push(id);
	}
	return moved;
}

/** Issue node ids for `owner/name#number` refs, aligned with `refs` (null: not found or not a space repo). One call each, at most `limit`. */
export async function resolveRefs(s: SpaceCtx, refs: { repo: string; number: number }[], limit = 10): Promise<(string | null)[]> {
	const ids: (string | null)[] = [];
	for (const r of refs.slice(0, limit)) {
		if (!s.repos.some((x) => x.repo_full_name.toLowerCase() === r.repo.toLowerCase())) {
			ids.push(null);
			continue;
		}
		const [owner, name] = r.repo.split('/');
		const d = await s.github.graphql<{ repository: { issue: { id: string } | null } | null }>(DOCS.IssueIdByNumber, { owner, name, n: r.number }, { allowPartial: true });
		ids.push(d.repository?.issue?.id ?? null);
	}
	return ids;
}
const present = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x))];
const statusName = (s: SpaceCtx, id: string) => statuses(s).find((o) => o.id === id)?.name ?? id;
const refOf = (s: SpaceCtx, id: string) => {
	const i = s.issues[id];
	return i ? `${i.repository.nameWithOwner}#${i.number}` : id;
};

/**
 * Load the space as the consenting person and run the shared checks: the Project still opens for them, the
 * config still names them (someone may have cleared it on github.com), they can still update the Project.
 * Logs the reason and returns null otherwise.
 */
async function loadAsActor(c: Context<AppEnv>, spaceId: string, event: string, actor: { session: Session; consent: Consent }, iids: string[] = []): Promise<SpaceCtx | null> {
	const { session, consent } = actor;
	let s: SpaceCtx;
	try {
		s = await loadSpace(c, session, spaceId, iids);
	} catch {
		await logAutomation(c.env, spaceId, event, 'skipped', `${consent.login} can no longer open the space's Project`);
		return null;
	}
	if (s.config.automation.actor?.login?.toLowerCase() !== consent.login.toLowerCase()) {
		await logAutomation(c.env, spaceId, event, 'skipped', `the space settings no longer name ${consent.login} as the automation account`);
		return null;
	}
	if (!s.project.viewerCanUpdate) {
		await logAutomation(c.env, spaceId, event, 'skipped', `${consent.login} no longer has write access to the Project`);
		return null;
	}
	return s;
}

/* ---------- webhook entry points ---------- */

interface PrPayload {
	action?: string;
	repository?: { full_name?: string };
	pull_request?: { title?: string; body?: string | null; merged?: boolean; draft?: boolean; html_url?: string; number?: number };
}

/** At most this many issues per PR (each is a move of two or three subrequests plus a comment). */
const PR_REFS = 8;

/** `pull_request` delivery: apply the space's PR rules, as the consenting person only. */
export async function applyPullRequest(c: Context<AppEnv>, spaceId: string, p: PrPayload): Promise<string[]> {
	const pr = p.pull_request;
	const repo = p.repository?.full_name;
	if (!pr || !repo) return [];
	const kind = p.action === 'closed' && pr.merged ? 'merged' : ['opened', 'reopened', 'ready_for_review'].includes(p.action ?? '') && !pr.draft ? 'opened' : null;
	if (!kind) return [];
	const refs = closingRefs(`${pr.title ?? ''}\n${pr.body ?? ''}`).map((r) => ({ repo: r.repo ?? repo, number: r.number }));
	if (!refs.length) return [];
	const label = `PR #${pr.number ?? '?'} ${kind}`;
	const event = `${label} in ${repo}`;
	const actor = await actorSession(c.env, spaceId);
	if ('off' in actor) return [];
	if ('skip' in actor) {
		await logAutomation(c.env, spaceId, event, 'skipped', actor.skip);
		return [];
	}
	let s = await loadAsActor(c, spaceId, event, actor);
	if (!s) return [];
	const target = kind === 'merged' ? s.config.automation.prMerged : s.config.automation.prOpened;
	// Automation rules for "pull request opened/merged" (automation-rules.ts), as the consenting person too.
	const rules = (await loadRules(c.env, spaceId)).filter((r) => r.enabled && r.trigger.event === (kind === 'merged' ? 'pr_merged' : 'pr_opened'));
	if (!target && !rules.length) return [];
	const ids = present(await resolveRefs(s, refs, PR_REFS));
	if (!ids.length) return [];
	s = await loadAsActor(c, spaceId, event, actor, ids);
	if (!s) return [];
	const moved: string[] = [];
	if (rules.length) {
		const evs = ids.map((itemId) => ({ kind: kind === 'merged' ? ('pr_merged' as const) : ('pr_opened' as const), itemId, actor: actor.consent.login, chain: [] }));
		await runRules(c, actor.session, spaceId, evs, `${actor.consent.login} (GitHub events)`, s);
	}
	if (!target) return moved;
	for (const id of ids) {
		const issue = s.issues[id];
		if (issue && !canWriteRepo(s, issue.repository.nameWithOwner)) {
			await logAutomation(c.env, spaceId, event, 'skipped', `${actor.consent.login} has no write access to ${issue.repository.nameWithOwner}`);
			continue;
		}
		await recordAppWrites(c.env, s.session.user.login, [{ issueId: id, kind: '*' }]);
		const done = await moveIssues(s, [id], target, true, `Moved by automation (${label})`);
		if (done.length) await logAutomation(c.env, spaceId, event, 'done', `moved ${refOf(s, id)} to ${statusName(s, target)} as ${actor.consent.login}`);
		moved.push(...done);
	}
	return moved;
}

interface PushPayload {
	repository?: { full_name?: string };
	commits?: { id: string; message: string; author?: { username?: string; name?: string } }[];
}

/** Smart commit commands per push (subrequest budget: each is a comment and/or a move plus its comment). */
const SMART_COMMANDS = 10;

/** `push` delivery: smart commits, as the consenting person only. */
export async function applySmartCommits(c: Context<AppEnv>, spaceId: string, p: PushPayload): Promise<{ comments: number; moved: string[] }> {
	const repo = p.repository?.full_name;
	const res = { comments: 0, moved: [] as string[] };
	if (!repo || !p.commits?.length) return res;
	const keyRow = await c.env.DB.prepare('select key from spaces where id = ?1').bind(spaceId).first<{ key: string }>();
	if (!keyRow) return res;
	const cmds = p.commits
		.flatMap((cm) => parseSmartCommits(cm.message, keyRow.key).map((x) => ({ ...x, sha: cm.id, by: cm.author?.username ?? cm.author?.name ?? 'someone' })))
		.slice(0, SMART_COMMANDS);
	if (!cmds.length) return res;
	const event = `push to ${repo} (commit ${cmds[0]!.sha.slice(0, 7)})`;
	const actor = await actorSession(c.env, spaceId);
	if ('off' in actor) return res;
	if ('skip' in actor) {
		await logAutomation(c.env, spaceId, event, 'skipped', actor.skip);
		return res;
	}
	const first = await loadAsActor(c, spaceId, event, actor);
	if (!first || !first.config.smartCommits) return res;
	const refs = cmds.map((x) => {
		const k = parseKey(x.key)!;
		const r = k.repoName
			? first.repos.find((y) => y.repo_full_name.split('/')[1]!.toLowerCase() === k.repoName!.toLowerCase())?.repo_full_name
			: first.repos.length === 1
				? first.repos[0]!.repo_full_name
				: repo;
		return { ...x, repo: r ?? repo, number: k.number };
	});
	const ids = await resolveRefs(first, refs, SMART_COMMANDS);
	if (!present(ids).length) return res;
	const s = await loadAsActor(c, spaceId, event, actor, present(ids));
	if (!s) return res;
	const list = statuses(s);
	for (const [i, cmd] of refs.entries()) {
		const id = ids[i];
		if (!id) continue;
		const issue = s.issues[id];
		if (!issue) continue;
		const ev = `commit ${cmd.sha.slice(0, 7)} by ${cmd.by}`;
		if (!canWriteRepo(s, issue.repository.nameWithOwner)) {
			await logAutomation(c.env, spaceId, ev, 'skipped', `${actor.consent.login} has no write access to ${issue.repository.nameWithOwner}`);
			continue;
		}
		// Made by the app: the github.com change reader skips these (github-notify.ts).
		await recordAppWrites(c.env, s.session.user.login, [{ issueId: id, kind: '*' }]);
		if (cmd.comment) {
			await s.github.rest('POST', `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}/comments`, {
				body: `${cmd.comment}\n\n_Posted by automation from commit ${cmd.sha.slice(0, 7)} by ${cmd.by}._`
			});
			res.comments++;
			await logAutomation(c.env, spaceId, ev, 'done', `commented on ${refOf(s, id)} as ${actor.consent.login}`);
		}
		const st = cmd.statusSlug ? statusForSlug(list, cmd.statusSlug) : undefined;
		if (st) {
			const done = await moveIssues(s, [id], st.id, false, `Moved by automation (${ev})`);
			if (done.length) await logAutomation(c.env, spaceId, ev, 'done', `moved ${refOf(s, id)} to ${st.name} as ${actor.consent.login}`);
			res.moved.push(...done);
		}
	}
	return res;
}

/* ---------- poll mode ---------- */

/** Most moves one changes poll makes (each move is two or three subrequests plus a comment). */
export const POLL_MOVES = 4;

type PrState = { number?: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; merged: boolean; isDraft: boolean };

/** The status a PR rule asks for, from the linked PR states (merged wins over open), with the PR and what happened to it. */
export function prRuleTarget(
	prs: PrState[],
	rules: { prOpened: string | null; prMerged: string | null }
): { statusId: string; pr: number | null; kind: 'opened' | 'merged' } | null {
	const merged = prs.find((p) => p.merged || p.state === 'MERGED');
	if (rules.prMerged && merged) return { statusId: rules.prMerged, pr: merged.number ?? null, kind: 'merged' };
	const open = prs.find((p) => p.state === 'OPEN' && !p.isDraft);
	if (rules.prOpened && open) return { statusId: rules.prOpened, pr: open.number ?? null, kind: 'opened' };
	return null;
}

/**
 * Changes poll for spaces without webhooks: for the changed issues in to-do and in-progress statuses, read the
 * states of the PRs that close them and apply the PR rules. Runs in the viewer's own session, and only for
 * viewers with write access (the Project and the issue's repo). Budget: one load, one PR read, POLL_MOVES moves.
 */
export async function applyPrRulesOnPoll(c: Context<AppEnv>, session: Session, spaceId: string, changedIds: string[]): Promise<string[]> {
	if (!changedIds.length) return [];
	const s = await loadSpace(c, session, spaceId, changedIds.slice(0, 20));
	const rules = s.config.automation;
	if (!rules.prOpened && !rules.prMerged) return [];
	if (!s.project.viewerCanUpdate) return [];
	const open = changedIds.filter((id) => {
		const issue = s.issues[id];
		const pi = issue ? projectItemOf(s, issue) : null;
		if (!issue || !pi || !canWriteRepo(s, issue.repository.nameWithOwner)) return false;
		const cat = categoryOf(s, toItem(s.config, s.keyRepos, issue, pi).statusId);
		return cat === 'todo' || cat === 'inprogress';
	});
	if (!open.length) return [];
	const d = await s.github.graphql<{ nodes: ({ id?: string; closedByPullRequestsReferences?: { nodes: (PrState | null)[] } } | null)[] }>(
		DOCS.LinkedPrStates,
		{ ids: open },
		{ allowPartial: true }
	);
	const moved: string[] = [];
	let budget = POLL_MOVES;
	for (const n of d.nodes ?? []) {
		if (!n?.id || budget <= 0) continue;
		const t = prRuleTarget((n.closedByPullRequestsReferences?.nodes ?? []).filter((x): x is PrState => !!x), rules);
		if (!t) continue;
		const label = `PR #${t.pr ?? '?'} ${t.kind}`;
		await recordAppWrites(c.env, s.session.user.login, [{ issueId: n.id, kind: '*' }]);
		const done = await moveIssues(s, [n.id], t.statusId, true, `Moved by automation (${label})`);
		if (done.length) {
			budget--;
			await logAutomation(c.env, spaceId, label, 'done', `moved ${refOf(s, n.id)} to ${statusName(s, t.statusId)} as ${session.user.login} (while their board was open)`);
		}
		moved.push(...done);
	}
	return moved;
}
