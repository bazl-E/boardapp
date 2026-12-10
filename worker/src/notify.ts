import type { NotificationKind, NotificationPrefs } from '@boardapp/shared/domain';
import { routeFromKey } from '@boardapp/shared/keys';
import type { Context } from 'hono';
import { decryptString } from './crypto';
import type { AppEnv, Env } from './env';
import { GitHub } from './github';
import { DOCS } from './gql-docs';
import { sendPush, type PushPayload, type VapidKeys } from './webpush';
import { emailForEvent } from './email';
import { loadRules } from './notify-rules';
import { ruleRecipients, ruleWantsWatchers, type RuleEvent } from '@boardapp/shared/notifyRules';

/**
 * Notifications after mutations (S24, S25).
 *
 * Who hears about an event: the item's assignees, its author, its watchers and anyone
 * @mentioned, minus the person who made the change. Some events name their audience
 * directly (`targets`): "assigned" goes to the new assignee, "mentioned" to the people named,
 * "created" (a child under a watched item) to the parent's watchers.
 * Each recipient's prefs then decide (event list, muted spaces, only my items), and
 * repeats on the same item and kind within 60 seconds fold into one row (`burst_count`).
 */

export const FOLD_WINDOW_MS = 60_000;

export const DEFAULT_PREFS: NotificationPrefs = {
	pushEnabled: true,
	events: ['assigned', 'status_changed', 'commented', 'mentioned', 'sprint_started', 'labeled', 'renamed'],
	mutedSpaces: [],
	onlyMyItems: false,
	githubChanges: true
};

export interface NotifyEvent {
	kind: NotificationKind;
	spaceId: string;
	spaceKey?: string;
	/** Issue node id; for sprint events, the sprint (iteration) id. */
	issueId: string;
	/** For display, e.g. APP-12; for sprint events, the sprint title. */
	issueKey: string;
	/** Issue number, for the link (absent for sprint events). */
	number?: number;
	actor: string; // login
	summary: string; // e.g. "moved APP-12 to In Review"
	assignees?: string[];
	author?: string | null;
	/** When set, only these logins are candidates (watchers, assignees and author are not added). */
	targets?: string[];
	/** Watchers of `issueId` are added unless `targets` is set. Default true. */
	includeWatchers?: boolean;
	/** Logins left out (for example people a comment mentions, who get "mentioned" instead). */
	exclude?: string[];
	/** Space notification rules add recipients (default true). */
	applyRules?: boolean;
	/** Made directly on github.com (github-notify.ts): people who turned off "Changes made on github.com" skip it. */
	fromGithub?: boolean;
}

const lc = (s: string) => s.toLowerCase();

/** @logins in Markdown, skipping code spans, e-mail addresses and team mentions (org/team). */
export function extractMentions(text: string | null | undefined): string[] {
	if (!text) return [];
	const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
	const out = new Set<string>();
	const re = /(^|[^A-Za-z0-9_`./@-])@([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})(?![A-Za-z0-9/-])/g;
	for (const m of clean.matchAll(re)) out.add(lc(m[2]!));
	return [...out];
}

/** Mentions in `next` that were not already in `prev` (edits only notify newly named people). */
export function newMentions(prev: string | null | undefined, next: string | null | undefined): string[] {
	const before = new Set(extractMentions(prev));
	return extractMentions(next).filter((m) => !before.has(m));
}

/** Candidate logins (lowercase) for an event, before prefs. */
export function selectRecipients(ev: Pick<NotifyEvent, 'actor' | 'assignees' | 'author' | 'targets' | 'exclude'>, watchers: string[] = []): string[] {
	const set = new Set<string>();
	if (ev.targets) for (const t of ev.targets) set.add(lc(t));
	else {
		for (const a of ev.assignees ?? []) set.add(lc(a));
		if (ev.author) set.add(lc(ev.author));
		for (const w of watchers) set.add(lc(w));
	}
	set.delete(lc(ev.actor));
	for (const x of ev.exclude ?? []) set.delete(lc(x));
	set.delete('');
	return [...set];
}

/** Does this recipient want this event? */
export function wants(prefs: NotificationPrefs, ev: Pick<NotifyEvent, 'kind' | 'spaceId' | 'assignees' | 'author' | 'targets' | 'fromGithub'>, login: string): boolean {
	if (!prefs.events.includes(ev.kind)) return false;
	if (ev.fromGithub && prefs.githubChanges === false) return false;
	if (prefs.mutedSpaces.includes(ev.spaceId)) return false;
	if (prefs.onlyMyItems) {
		const me = lc(login);
		const mine =
			(ev.assignees ?? []).some((a) => lc(a) === me) ||
			(!!ev.author && lc(ev.author) === me) ||
			(ev.kind !== 'created' && (ev.targets ?? []).some((t) => lc(t) === me));
		if (!mine) return false;
	}
	return true;
}

interface UserRow {
	id: string;
	login: string;
}
interface PrefsRow {
	user_id: string;
	push_enabled: number;
	events: string;
	muted_spaces: string;
	only_my_items: number;
	github_changes: number | null;
}

function parsePrefs(r: PrefsRow | undefined): NotificationPrefs {
	if (!r) return DEFAULT_PREFS;
	try {
		return { pushEnabled: !!r.push_enabled, events: JSON.parse(r.events), mutedSpaces: JSON.parse(r.muted_spaces), onlyMyItems: !!r.only_my_items, githubChanges: r.github_changes !== 0 };
	} catch {
		return DEFAULT_PREFS;
	}
}

function placeholders(n: number, from = 1): string {
	return Array.from({ length: n }, (_, i) => `?${i + from}`).join(', ');
}

/** RFC 8292 contact for push services: VAPID_SUBJECT, else the app's own https URL (never a personal address in the code). */
export function vapidSubject(env: Env): string {
	if (env.VAPID_SUBJECT) return env.VAPID_SUBJECT;
	return /^https:\/\//.test(env.APP_URL ?? '') ? env.APP_URL.replace(/\/$/, '') : 'mailto:admin@example.com';
}

export function vapidKeys(env: Env): VapidKeys | null {
	if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
	return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: vapidSubject(env) };
}

export interface NotifyResult {
	inserted: string[]; // user ids with a new row
	folded: string[]; // user ids whose recent row was bumped
	pushed: number;
}

export interface NotifyOptions {
	now?: number;
	/** Replaces sending (tests). */
	push?: (userId: string, payload: PushPayload) => Promise<number>;
	/** Replaces the per-watcher GitHub access check (tests). */
	access?: (userId: string, issueId: string) => Promise<boolean | null>;
	/**
	 * Outgoing requests this event may still make (access checks, pushes, emails), shared by several events of one
	 * invocation (github-notify.ts). Without it each event has its own caps (MAX_WATCHER_CHECKS, MAX_PUSHES).
	 */
	budget?: { left: number };
}

/** Watchers checked against GitHub per event (one GraphQL call each, inside the 50-subrequest budget). */
export const MAX_WATCHER_CHECKS = 10;

/**
 * Can this user still read the issue on GitHub? Uses the user's own newest live session token.
 * true: readable. false: GitHub says the node is not visible to them. null: unknown (no session,
 * token expired, GitHub error), so we neither notify nor drop the watch.
 */
export async function userCanReadIssue(env: Env, userId: string, issueId: string): Promise<boolean | null> {
	const row = await env.DB.prepare(
		'select token_ciphertext from sessions where user_id = ?1 and revoked_at is null and expires_at > ?2 and created_at > ?3 order by last_seen_at desc limit 1'
	)
		.bind(userId, new Date().toISOString(), new Date(Date.now() - 30 * 86400_000).toISOString())
		.first<{ token_ciphertext: string }>();
	if (!row) return null;
	try {
		const token = await decryptString(row.token_ciphertext, env.SESSION_KEY);
		const d = await new GitHub(token).graphql<{ node: { id?: string } | null }>(DOCS.WatchAccess, { id: issueId }, { allowPartial: true });
		return !!d.node?.id;
	} catch {
		return null;
	}
}

/** Link for a push: keeps the repo segment of multi-repo keys (`APP-api-7` opens `item/api-7`, REV-17). */
export function itemUrl(ev: Pick<NotifyEvent, 'spaceKey' | 'number'> & { issueKey?: string }): string {
	if (!ev.spaceKey) return '/';
	if (!ev.number) return `/s/${ev.spaceKey}/board`;
	return `/s/${ev.spaceKey}/item/${(ev.issueKey && routeFromKey(ev.issueKey)) || ev.number}`;
}

/** Write notification rows (folding repeats) and send push. Safe to call without awaiting through waitUntil. */
export async function notify(env: Env, ev: NotifyEvent, opts: NotifyOptions = {}): Promise<NotifyResult> {
	const db = env.DB;
	const now = opts.now ?? Date.now();
	const result: NotifyResult = { inserted: [], folded: [], pushed: 0 };

	// Space notification rules (space settings) add recipients on top of the usual audience; prefs still decide.
	const ruleSet = ev.applyRules === false ? null : await loadRules(env, ev.spaceId).catch(() => null);
	const rule = ruleSet?.rules[ev.kind as RuleEvent];
	const realCheck = opts.access ?? ((uid: string, iid: string) => userCanReadIssue(env, uid, iid));
	const budget = opts.budget;
	// Out of budget: the person stays unknown (not notified, watch kept), as when GitHub does not answer.
	const check = async (uid: string, iid: string): Promise<boolean | null> => {
		if (budget) {
			if (budget.left <= 0) return null;
			budget.left--;
		}
		return realCheck(uid, iid);
	};
	let checks = 0;

	let watchers: string[] = [];
	if ((!ev.targets && ev.includeWatchers !== false) || ruleWantsWatchers(rule)) {
		const w = await db
			.prepare('select u.id, u.login from watches w join users u on u.id = w.user_id where w.issue_node_id = ?1')
			.bind(ev.issueId)
			.all<{ id: string; login: string }>();
		// Watching is not proof of access (REV-01): people who are not on the item through GitHub
		// itself (assignee, author) are re-checked with their own token; gone access drops the watch.
		const onItem = new Set([...(ev.assignees ?? []), ev.author ?? ''].map(lc));
		for (const r of w.results) {
			if (onItem.has(lc(r.login))) {
				watchers.push(r.login);
				continue;
			}
			if (lc(r.login) === lc(ev.actor) || checks >= MAX_WATCHER_CHECKS) continue;
			checks++;
			const ok = await check(r.id, ev.issueId);
			if (ok) watchers.push(r.login);
			else if (ok === false) await db.prepare('delete from watches where user_id = ?1 and issue_node_id = ?2').bind(r.id, ev.issueId).run();
		}
	}
	const base = selectRecipients(ev, ev.targets ? [] : watchers);
	const excluded = new Set([lc(ev.actor), ...(ev.exclude ?? []).map(lc)]);
	const extra = ruleRecipients(rule, { assignees: ev.assignees, author: ev.author, watchers, admins: ruleSet?.admins }).filter((l) => !excluded.has(l) && !base.includes(l));
	const logins = [...base, ...extra];
	if (!logins.length) return result;

	let users = (await db.prepare(`select id, login from users where lower(login) in (${placeholders(logins.length)})`).bind(...logins).all<UserRow>()).results;
	// People a rule adds who are not on the item through GitHub (assignee, author, a checked watcher) must still be
	// able to read it (REV-01). Sprint events carry no item text, so they skip the check.
	if (extra.length && ev.kind !== 'sprint_started' && ev.kind !== 'sprint_completed') {
		const known = new Set([...(ev.assignees ?? []), ev.author ?? '', ...watchers].map(lc));
		const extraSet = new Set(extra);
		const keep: UserRow[] = [];
		for (const u of users) {
			const l = lc(u.login);
			if (!extraSet.has(l) || known.has(l)) {
				keep.push(u);
				continue;
			}
			if (checks >= MAX_WATCHER_CHECKS) continue;
			checks++;
			if ((await check(u.id, ev.issueId)) === true) keep.push(u);
		}
		users = keep;
	}
	if (!users.length) return result;
	const prefsRows = (await db.prepare(`select user_id, push_enabled, events, muted_spaces, only_my_items, github_changes from notification_prefs where user_id in (${placeholders(users.length)})`)
		.bind(...users.map((u) => u.id))
		.all<PrefsRow>()).results;
	const prefsOf = new Map(prefsRows.map((r) => [r.user_id, parsePrefs(r)]));

	const nowIso = new Date(now).toISOString();
	const since = new Date(now - FOLD_WINDOW_MS).toISOString();
	const summary = ev.summary.slice(0, 300);
	const pushTo: string[] = [];

	// REV-12: a fixed number of D1 statements per event, whatever the audience size:
	// one read of recent rows for every recipient, then one batch of inserts and updates.
	const wanted = users.filter((u) => wants(prefsOf.get(u.id) ?? DEFAULT_PREFS, ev, u.login));
	if (!wanted.length) return result;
	const recentRows = (await db
		.prepare(
			`select id, user_id from notifications where issue_node_id = ?1 and kind = ?2 and created_at >= ?3 and user_id in (${placeholders(wanted.length, 4)}) order by created_at desc`
		)
		.bind(ev.issueId, ev.kind, since, ...wanted.map((u) => u.id))
		.all<{ id: string; user_id: string }>()).results;
	const recentOf = new Map<string, string>();
	for (const r of recentRows) if (!recentOf.has(r.user_id)) recentOf.set(r.user_id, r.id);
	const writes: D1PreparedStatement[] = [];
	for (const u of wanted) {
		const recent = recentOf.get(u.id);
		if (recent) {
			writes.push(
				db
					.prepare('update notifications set burst_count = burst_count + 1, summary = ?1, actor_login = ?2, created_at = ?3, updated_at = ?3, read_at = null where id = ?4')
					.bind(summary, ev.actor, nowIso, recent)
			);
			result.folded.push(u.id);
		} else {
			writes.push(
				db
					.prepare(
						'insert into notifications (id, user_id, space_id, issue_node_id, issue_key, kind, actor_login, summary, burst_count, created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)'
					)
					.bind(crypto.randomUUID(), u.id, ev.spaceId, ev.issueId, ev.issueKey, ev.kind, ev.actor, summary, nowIso)
			);
			result.inserted.push(u.id);
			// Folded repeats stay quiet: one push per burst.
			if ((prefsOf.get(u.id) ?? DEFAULT_PREFS).pushEnabled) pushTo.push(u.id);
		}
	}
	await db.batch(writes);

	// Email (off unless a provider is set up): only new rows, never folded repeats.
	const fresh = new Set(result.inserted);
	const mailMax = budget ? Math.max(0, Math.min(budget.left, 3)) : undefined;
	if (mailMax !== 0) {
		const sent = await emailForEvent(env, ev, wanted.filter((u) => fresh.has(u.id)), watchers, now, mailMax).catch((e) => (console.warn('mail failed', String(e)), 0));
		if (budget) budget.left -= sent;
	}

	if (pushTo.length) {
		const payload: PushPayload = { title: `${ev.issueKey}: ${ev.actor}`, body: summary, url: itemUrl(ev), tag: `${ev.issueId}:${ev.kind}` };
		// Pushes are subrequests: at most MAX_PUSHES per event (and what the shared budget has left). Everyone still gets the inbox row.
		const max = budget ? Math.max(0, Math.min(MAX_PUSHES, budget.left)) : MAX_PUSHES;
		if (opts.push) {
			for (const id of pushTo.slice(0, max)) {
				if (budget) budget.left--;
				result.pushed += await opts.push(id, payload).catch(() => 0);
			}
		} else if (max > 0) {
			const r = await pushToUsers(env, pushTo, payload, max).catch(() => ({ ok: 0, tried: 0 }));
			result.pushed += r.ok;
			if (budget) budget.left -= r.tried;
		}
	}
	return result;
}

/** Push subscriptions sent per notification event (each is one outgoing fetch; the Worker allows 50 per invocation). */
export const MAX_PUSHES = 20;

/** Push to every subscription of a user. Drops gone subscriptions (404, 410), counts other failures. Returns how many were delivered. */
export async function pushToUser(env: Env, userId: string, payload: PushPayload): Promise<number> {
	return (await pushToUsers(env, [userId], payload)).ok;
}

/** Push to the subscriptions of several users (at most `max`, MAX_PUSHES by default), with one D1 read and one D1 batch. `tried`: pushes sent out. */
export async function pushToUsers(env: Env, userIds: string[], payload: PushPayload, max = MAX_PUSHES): Promise<{ ok: number; tried: number }> {
	const keys = vapidKeys(env);
	if (!keys || !userIds.length || max <= 0) return { ok: 0, tried: 0 };
	const subs = (await env.DB.prepare(
		`select id, endpoint, p256dh, auth from push_subscriptions where failure_count < 3 and user_id in (${placeholders(userIds.length)}) limit ${Math.min(MAX_PUSHES, Math.floor(max))}`
	)
		.bind(...userIds)
		.all<{ id: string; endpoint: string; p256dh: string; auth: string }>()).results;
	let ok = 0;
	const writes: D1PreparedStatement[] = [];
	for (const s of subs) {
		let status = 0;
		try {
			status = await sendPush(s, payload, keys);
		} catch {
			status = 0;
		}
		if (status >= 200 && status < 300) {
			ok++;
			writes.push(env.DB.prepare("update push_subscriptions set failure_count = 0, last_success_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where id = ?1").bind(s.id));
		} else if (status === 404 || status === 410) {
			writes.push(env.DB.prepare('delete from push_subscriptions where id = ?1').bind(s.id));
		} else {
			writes.push(env.DB.prepare("update push_subscriptions set failure_count = failure_count + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where id = ?1").bind(s.id));
		}
	}
	if (writes.length) await env.DB.batch(writes);
	return { ok, tried: subs.length };
}

/** Run notifications after the response (waitUntil); never fails the request. */
export function notifyLater(c: Context<AppEnv>, events: (NotifyEvent | null | undefined)[] | (() => Promise<(NotifyEvent | null | undefined)[]>)): void {
	const run = async () => {
		const list = typeof events === 'function' ? await events() : events;
		for (const ev of list) if (ev) await notify(c.env, ev);
	};
	const p = run().catch((e) => console.warn('notify failed', String(e)));
	try {
		c.executionCtx.waitUntil(p);
	} catch {
		/* no execution context (unit tests): the promise still runs */
	}
}

/* ---------------- event builders (pure; used by the handlers) ---------------- */

export interface ItemFacts {
	spaceId: string;
	spaceKey: string;
	issueId: string;
	key: string;
	number: number;
	assignees: string[];
	author?: string | null;
}

function base(f: ItemFacts, actor: string) {
	return { spaceId: f.spaceId, spaceKey: f.spaceKey, issueId: f.issueId, issueKey: f.key, number: f.number, actor, assignees: f.assignees, author: f.author ?? null };
}

/** Field change events (status, priority, sprint). `label` is the new value's display name. */
export function fieldEvent(f: ItemFacts, actor: string, field: string, label: string | null): NotifyEvent | null {
	const kind: NotificationKind | null = field === 'status' ? 'status_changed' : field === 'priority' ? 'priority_changed' : field === 'sprint' ? 'sprint_changed' : null;
	if (!kind) return null;
	const what =
		kind === 'status_changed'
			? `moved ${f.key} to ${label ?? 'no status'}`
			: kind === 'priority_changed'
				? `set ${f.key} priority to ${label ?? 'none'}`
				: label
					? `put ${f.key} in ${label}`
					: `moved ${f.key} to the backlog`;
	return { ...base(f, actor), kind, summary: what };
}

/** Assignment changes: one event per added and per removed person. */
export function assigneeEvents(f: ItemFacts, actor: string, before: string[], after: string[], title: string): NotifyEvent[] {
	const b = new Set(before.map(lc));
	const a = new Set(after.map(lc));
	const added = after.filter((x) => !b.has(lc(x)));
	const removed = before.filter((x) => !a.has(lc(x)));
	const out: NotifyEvent[] = [];
	if (added.length) out.push({ ...base(f, actor), assignees: after, kind: 'assigned', targets: added, summary: `assigned you ${f.key}: ${title}` });
	if (removed.length) out.push({ ...base(f, actor), assignees: after, kind: 'unassigned', targets: removed, summary: `took you off ${f.key}: ${title}` });
	return out;
}

export function mentionEvent(f: ItemFacts, actor: string, mentions: string[], where: 'comment' | 'description'): NotifyEvent | null {
	if (!mentions.length) return null;
	return { ...base(f, actor), kind: 'mentioned', targets: mentions, summary: `mentioned you in ${where === 'comment' ? 'a comment on' : 'the description of'} ${f.key}` };
}

/**
 * A comment: assignees, author and watchers hear "commented"; people it mentions get "mentioned" instead.
 * The summary carries no comment text (REV-01): the inbox and push are not access-checked per read,
 * so the text is fetched with the reader's own token when they open the item.
 */
export function commentEvents(f: ItemFacts, actor: string, body: string): NotifyEvent[] {
	const mentions = extractMentions(body);
	const out: NotifyEvent[] = [];
	const m = mentionEvent(f, actor, mentions, 'comment');
	if (m) out.push(m);
	out.push({ ...base(f, actor), kind: 'commented', summary: `commented on ${f.key}`, exclude: mentions });
	return out;
}

export function sprintEvent(spaceId: string, spaceKey: string, sprintId: string, title: string, actor: string, kind: 'sprint_started' | 'sprint_completed', people: string[]): NotifyEvent {
	return {
		kind,
		spaceId,
		spaceKey,
		issueId: sprintId,
		issueKey: title,
		actor,
		targets: people,
		summary: kind === 'sprint_started' ? `started ${title}` : `completed ${title}`
	};
}

/** A new work item, for the space's "created" rule only (no default audience). */
export function createdEvent(f: ItemFacts & { title: string }, actor: string): NotifyEvent {
	return { ...base(f, actor), kind: 'created', targets: [], summary: `created ${f.key}: ${f.title}` };
}
