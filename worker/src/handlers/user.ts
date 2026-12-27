import type { NotificationKind, NotificationPrefs, SavedFilter } from '@boardapp/shared/domain';
import { deleteCookie } from 'hono/cookie';
import { routeFromKey } from '@boardapp/shared/keys';
import { forbidden, HttpError, notFound } from '../errors';
import { revokeGrant, type GrantRow } from '../mcp/grants';
import { oauthHelpers } from '../mcp/oauth';
import { decryptString } from '../crypto';
import { clientFor, viaOf } from '../github-app';
import { implement } from '../routes';
import { cookieName, isLocalHttp } from '../session';
import { loadSpace, requireIssue, requireProjectItem } from '../space';

/* ---------- DELETE /me ---------- */

implement('DELETE /me', async (c, { session }) => {
	const grants = (await c.env.DB.prepare('select * from mcp_grants where user_id = ?1').bind(session.user.id).all<GrantRow>()).results;
	// Withdraw boardapp's access on GitHub (best effort), once per GitHub app the person used, then delete every row
	// of ours for the user.
	const tokens = new Map([[session.via, session.token]]);
	const kept = await c.env.DB.prepare('select via, token_ciphertext from sessions where user_id = ?1').bind(session.user.id).all<{ via: string; token_ciphertext: string }>();
	for (const r of [...kept.results, ...grants.filter((g) => !g.revoked_at)]) {
		const via = viaOf(r.via);
		if (tokens.has(via)) continue;
		const t = await decryptString(r.token_ciphertext, c.env.SESSION_KEY).catch(() => null);
		if (t) tokens.set(via, t);
	}
	for (const [via, token] of tokens) {
		const client = clientFor(c.env, via);
		if (!client) continue;
		try {
			await fetch(`https://api.github.com/applications/${client.id}/grant`, {
				method: 'DELETE',
				headers: {
					authorization: 'Basic ' + btoa(`${client.id}:${client.secret}`),
					accept: 'application/vnd.github+json',
					'content-type': 'application/json',
					'user-agent': 'boardapp'
				},
				body: JSON.stringify({ access_token: token })
			});
		} catch {
			/* GitHub down: our rows still go */
		}
	}
	// Connected assistants: their tokens live in KV, outside the database's cascade.
	for (const g of grants) await revokeGrant({ ...c.env, OAUTH_PROVIDER: oauthHelpers(c.env) }, g);
	await c.env.DB.batch([
		c.env.DB.prepare('update spaces set created_by = null where created_by = ?1').bind(session.user.id),
		// Rows that name the person without a foreign key: call records, and filters other people shared with them.
		c.env.DB.prepare('delete from mcp_audit where user_id = ?1').bind(session.user.id),
		c.env.DB.prepare('delete from saved_filter_shares where login = ?1').bind(session.user.login),
		c.env.DB.prepare('update ticket_messages set login = null where login = ?1').bind(session.user.login),
		c.env.DB.prepare('delete from users where id = ?1').bind(session.user.id)
	]);
	deleteCookie(c, cookieName(c), { path: '/', secure: !isLocalHttp(c) });
	return null;
});

/* ---------- watch ---------- */

implement('PUT /items/:iid/watch', async (c, { params, body, session }) => {
	// The caller must be able to read the issue on GitHub, and it must be in this space (REV-01).
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	requireProjectItem(s, requireIssue(s, params.iid));
	await c.env.DB.prepare('insert or ignore into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(session.user.id, body.sid, params.iid).run();
	return { ok: true as const };
});

implement('DELETE /items/:iid/watch', async (c, { params, session }) => {
	await c.env.DB.prepare('delete from watches where user_id = ?1 and issue_node_id = ?2').bind(session.user.id, params.iid).run();
	return { ok: true as const };
});

/* ---------- saved filters ---------- */

// A filter belongs to its owner. The owner can share it with people by login (saved_filter_shares): a viewer runs it,
// an editor may also change its name, description and query. Only the owner stars, moves, shares or deletes it.

interface FilterRow {
	id: string;
	user_id: string;
	name: string;
	query: string;
	space_id: string | null;
	starred: number;
	description: string | null;
	owner_login: string;
	can_edit?: number | null;
}
type ShareRow = { login: string; can_edit: number };
const FILTER_COLS = 'f.id, f.user_id, f.name, f.query, f.space_id, f.starred, f.description, u.login as owner_login';

function toFilter(r: FilterRow, me: string, shares?: ShareRow[]): SavedFilter {
	const mine = r.user_id === me;
	const out: SavedFilter = {
		id: r.id,
		name: r.name,
		query: r.query,
		spaceId: r.space_id,
		// Someone else's filter is never starred for the viewer: the star is the owner's.
		starred: mine && !!r.starred,
		description: r.description,
		owner: r.owner_login,
		access: mine ? 'owner' : r.can_edit ? 'edit' : 'view'
	};
	if (mine) {
		out.viewers = (shares ?? []).filter((s) => !s.can_edit).map((s) => s.login);
		out.editors = (shares ?? []).filter((s) => !!s.can_edit).map((s) => s.login);
	}
	return out;
}

function uniqueName(e: unknown): never {
	if (String(e).includes('UNIQUE')) throw new HttpError(409, 'conflict', 'You already have a filter with that name');
	throw e;
}

/** Share rows of the given filters, by filter id. */
async function sharesOf(db: D1Database, ids: string[]): Promise<Map<string, ShareRow[]>> {
	const out = new Map<string, ShareRow[]>();
	if (!ids.length) return out;
	const r = await db
		.prepare('select filter_id, login, can_edit from saved_filter_shares where filter_id in (select value from json_each(?1)) order by login')
		.bind(JSON.stringify(ids))
		.all<ShareRow & { filter_id: string }>();
	for (const s of r.results) out.set(s.filter_id, [...(out.get(s.filter_id) ?? []), { login: s.login, can_edit: s.can_edit }]);
	return out;
}

/** Replace the share lists: editors win when a login is in both; the owner is never listed. */
export function shareStatements(db: D1Database, id: string, owner: string, viewers: string[] | undefined, editors: string[] | undefined): D1PreparedStatement[] {
	if (viewers === undefined && editors === undefined) return [];
	const lc = (s: string) => s.toLowerCase();
	const ed = new Map((editors ?? []).filter((l) => lc(l) !== lc(owner)).map((l) => [lc(l), l]));
	const vw = new Map((viewers ?? []).filter((l) => lc(l) !== lc(owner) && !ed.has(lc(l))).map((l) => [lc(l), l]));
	return [
		db.prepare('delete from saved_filter_shares where filter_id = ?1').bind(id),
		...[...vw.values()].map((l) => db.prepare('insert into saved_filter_shares (filter_id, login, can_edit) values (?1, ?2, 0)').bind(id, l)),
		...[...ed.values()].map((l) => db.prepare('insert into saved_filter_shares (filter_id, login, can_edit) values (?1, ?2, 1)').bind(id, l))
	];
}

/** The filter as the caller may see it (their own, or shared with their login), or null. */
async function filterFor(db: D1Database, id: string, user: { id: string; login: string }): Promise<FilterRow | null> {
	return db
		.prepare(
			`select ${FILTER_COLS}, sh.can_edit from saved_filters f join users u on u.id = f.user_id
			   left join saved_filter_shares sh on sh.filter_id = f.id and sh.login = ?3 collate nocase
			  where f.id = ?1 and (f.user_id = ?2 or sh.login is not null)`
		)
		.bind(id, user.id, user.login)
		.first<FilterRow>();
}

implement('GET /filters', async (c, { session }) => {
	const db = c.env.DB;
	const own = await db.prepare(`select ${FILTER_COLS} from saved_filters f join users u on u.id = f.user_id where f.user_id = ?1 order by f.name`).bind(session.user.id).all<FilterRow>();
	const shared = await db
		.prepare(
			`select ${FILTER_COLS}, sh.can_edit from saved_filters f join users u on u.id = f.user_id
			   join saved_filter_shares sh on sh.filter_id = f.id
			  where sh.login = ?1 collate nocase and f.user_id != ?2 order by f.name`
		)
		.bind(session.user.login, session.user.id)
		.all<FilterRow>();
	const shares = await sharesOf(db, own.results.map((r) => r.id));
	return { filters: [...own.results.map((r) => toFilter(r, session.user.id, shares.get(r.id))), ...shared.results.map((r) => toFilter(r, session.user.id))] };
});

implement('POST /filters', async (c, { body, session }) => {
	const db = c.env.DB;
	const id = crypto.randomUUID();
	await db
		.batch([
			db
				.prepare('insert into saved_filters (id, user_id, space_id, name, query, starred, description) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
				.bind(id, session.user.id, body.spaceId ?? null, body.name, body.query, body.starred === false ? 0 : 1, body.description?.trim() || null),
			...shareStatements(db, id, session.user.login, body.viewers, body.editors)
		])
		.catch(uniqueName);
	const row = await filterFor(db, id, session.user);
	return toFilter(row!, session.user.id, (await sharesOf(db, [id])).get(id));
});

implement('PATCH /filters', async (c, { body, session }) => {
	const db = c.env.DB;
	const cur = await filterFor(db, body.id, session.user);
	if (!cur) throw notFound('Filter not found');
	const mine = cur.user_id === session.user.id;
	if (!mine) {
		if (!cur.can_edit) throw forbidden('You can run this filter but not change it. Ask its owner to make you an editor.');
		if ((['starred', 'spaceId', 'viewers', 'editors'] as const).some((k) => body[k] !== undefined)) throw forbidden('Only the owner can star, move or share this filter');
	}
	const description = body.description === undefined ? cur.description : body.description?.trim() || null;
	const spaceId = body.spaceId === undefined ? cur.space_id : body.spaceId;
	const starred = body.starred === undefined ? !!cur.starred : body.starred;
	await db
		.batch([
			db
				.prepare(
					"update saved_filters set name = ?1, query = ?2, space_id = ?3, starred = ?4, description = ?5, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where id = ?6"
				)
				.bind(body.name ?? cur.name, body.query ?? cur.query, spaceId, starred ? 1 : 0, description, body.id),
			...(mine ? shareStatements(db, body.id, session.user.login, body.viewers, body.editors) : [])
		])
		.catch(uniqueName);
	const row = await filterFor(db, body.id, session.user);
	return toFilter(row!, session.user.id, mine ? (await sharesOf(db, [body.id])).get(body.id) : undefined);
});

implement('DELETE /filters', async (c, { body, session }) => {
	// Only the owner deletes; for anyone else this matches nothing.
	await c.env.DB.prepare('delete from saved_filters where id = ?1 and user_id = ?2').bind(body.id, session.user.id).run();
	return null;
});

/* ---------- notifications ---------- */

interface NotificationRow {
	id: string;
	space_id: string | null;
	issue_node_id: string;
	issue_key: string;
	kind: NotificationKind;
	actor_login: string;
	summary: string;
	burst_count: number;
	read_at: string | null;
	created_at: string;
	space_key: string | null;
}

implement('GET /notifications', async (c, { query, session }) => {
	const [at, id] = query.cursor ? query.cursor.split('|') : [null, null];
	const rows = await c.env.DB.prepare(
		`select n.id, n.space_id, n.issue_node_id, n.issue_key, n.kind, n.actor_login, n.summary, n.burst_count, n.read_at, n.created_at, s.key as space_key
		   from notifications n left join spaces s on s.id = n.space_id
		  where n.user_id = ?1 and (?2 is null or n.created_at < ?2 or (n.created_at = ?2 and n.id < ?3))
		  order by n.created_at desc, n.id desc limit 51`
	)
		.bind(session.user.id, at, id)
		.all<NotificationRow>();
	const page = rows.results.slice(0, 50);
	const unread = await c.env.DB.prepare('select count(*) as n from notifications where user_id = ?1 and read_at is null').bind(session.user.id).first<{ n: number }>();
	const last = page.at(-1);
	return {
		items: page.map((r) => ({
			id: r.id,
			spaceId: r.space_id,
			issueId: r.issue_node_id,
			issueKey: r.issue_key,
			kind: r.kind,
			actorLogin: r.actor_login,
			summary: r.summary,
			burstCount: r.burst_count,
			readAt: r.read_at,
			createdAt: r.created_at,
			spaceKey: r.space_key,
			number: r.kind === 'sprint_started' || r.kind === 'sprint_completed' ? null : Number(/(\d+)$/.exec(r.issue_key)?.[1] ?? 0) || null,
			route: r.kind === 'sprint_started' || r.kind === 'sprint_completed' ? null : routeFromKey(r.issue_key)
		})),
		cursor: rows.results.length > 50 && last ? `${last.created_at}|${last.id}` : null,
		unread: unread?.n ?? 0
	};
});

implement('POST /notifications/read', async (c, { body, session }) => {
	const now = new Date().toISOString();
	if (body.all) await c.env.DB.prepare('update notifications set read_at = ?1 where user_id = ?2 and read_at is null').bind(now, session.user.id).run();
	else if (body.ids?.length)
		await c.env.DB.batch(
			body.ids.slice(0, 100).map((id) => c.env.DB.prepare('update notifications set read_at = ?1 where id = ?2 and user_id = ?3 and read_at is null').bind(now, id, session.user.id))
		);
	return { ok: true as const };
});

/* ---------- notification prefs ---------- */

const DEFAULT_PREFS: NotificationPrefs = {
	pushEnabled: true,
	events: ['assigned', 'status_changed', 'commented', 'mentioned', 'sprint_started', 'labeled', 'renamed'],
	mutedSpaces: [],
	onlyMyItems: false,
	githubChanges: true
};

implement('GET /me/notification-prefs', async (c, { session }) => {
	const r = await c.env.DB.prepare('select push_enabled, events, muted_spaces, only_my_items, github_changes from notification_prefs where user_id = ?1')
		.bind(session.user.id)
		.first<{ push_enabled: number; events: string; muted_spaces: string; only_my_items: number; github_changes: number }>();
	if (!r) return DEFAULT_PREFS;
	return { pushEnabled: !!r.push_enabled, events: JSON.parse(r.events), mutedSpaces: JSON.parse(r.muted_spaces), onlyMyItems: !!r.only_my_items, githubChanges: r.github_changes !== 0 };
});

implement('PUT /me/notification-prefs', async (c, { body, session }) => {
	// `githubChanges` left out (older clients, MCP) keeps the saved value.
	await c.env.DB.prepare(
		`insert into notification_prefs (user_id, push_enabled, events, muted_spaces, only_my_items, github_changes) values (?1, ?2, ?3, ?4, ?5, coalesce(?6, 1))
		 on conflict (user_id) do update set push_enabled = excluded.push_enabled, events = excluded.events, muted_spaces = excluded.muted_spaces,
		   only_my_items = excluded.only_my_items, github_changes = coalesce(?6, notification_prefs.github_changes), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
	)
		.bind(session.user.id, body.pushEnabled ? 1 : 0, JSON.stringify(body.events), JSON.stringify(body.mutedSpaces), body.onlyMyItems ? 1 : 0, body.githubChanges === undefined ? null : body.githubChanges ? 1 : 0)
		.run();
	const r = await c.env.DB.prepare('select github_changes from notification_prefs where user_id = ?1').bind(session.user.id).first<{ github_changes: number }>();
	return { ...body, githubChanges: r?.github_changes !== 0 };
});

/* ---------- push subscriptions (sending lives in notify.ts) ---------- */

implement('GET /push/vapid-key', async (c) => ({ publicKey: c.env.VAPID_PUBLIC_KEY ?? null }));

/** Push services browsers hand out endpoints for (REV-22): the Worker only ever POSTs to these. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9.-]+\.push\.services\.mozilla\.com$/, /^[a-z0-9.-]+\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
	try {
		const u = new URL(endpoint);
		return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
	} catch {
		return false;
	}
}

implement('POST /push/subscriptions', async (c, { body, session }) => {
	if (!isPushEndpoint(body.endpoint)) throw new HttpError(400, 'invalid', 'Not a browser push service endpoint');
	// An endpoint already registered by someone else is never taken over (REV-22).
	const r = await c.env.DB.prepare(
		`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, device_label) values (?1, ?2, ?3, ?4, ?5, ?6)
		 on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth,
		   device_label = excluded.device_label, failure_count = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
		 where push_subscriptions.user_id = excluded.user_id`
	)
		.bind(crypto.randomUUID(), session.user.id, body.endpoint, body.keys.p256dh, body.keys.auth, body.deviceLabel ?? null)
		.run();
	if (!r.meta.changes) throw new HttpError(409, 'conflict', 'This push endpoint belongs to another account');
	return { ok: true as const };
});

implement('DELETE /push/subscriptions', async (c, { body, session }) => {
	await c.env.DB.prepare('delete from push_subscriptions where endpoint = ?1 and user_id = ?2').bind(body.endpoint, session.user.id).run();
	return { ok: true as const };
});
