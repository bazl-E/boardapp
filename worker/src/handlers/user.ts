import type { NotificationKind, NotificationPrefs, SavedFilter } from '@boardapp/shared/domain';
import { deleteCookie } from 'hono/cookie';
import { routeFromKey } from '@boardapp/shared/keys';
import { HttpError, notFound } from '../errors';
import { implement } from '../routes';
import { cookieName, isLocalHttp } from '../session';
import { loadSpace, requireIssue, requireProjectItem } from '../space';

/* ---------- DELETE /me ---------- */

implement('DELETE /me', async (c, { session }) => {
	// Revoke the OAuth grant on GitHub (best effort), then delete every row of ours for the user.
	try {
		await fetch(`https://api.github.com/applications/${c.env.GITHUB_CLIENT_ID}/grant`, {
			method: 'DELETE',
			headers: {
				authorization: 'Basic ' + btoa(`${c.env.GITHUB_CLIENT_ID}:${c.env.GITHUB_CLIENT_SECRET}`),
				accept: 'application/vnd.github+json',
				'content-type': 'application/json',
				'user-agent': 'boardapp'
			},
			body: JSON.stringify({ access_token: session.token })
		});
	} catch {
		/* GitHub down: our rows still go */
	}
	await c.env.DB.batch([
		c.env.DB.prepare('update spaces set created_by = null where created_by = ?1').bind(session.user.id),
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

interface FilterRow {
	id: string;
	name: string;
	query: string;
	space_id: string | null;
	starred: number;
}
const toFilter = (r: FilterRow): SavedFilter => ({ id: r.id, name: r.name, query: r.query, spaceId: r.space_id, starred: !!r.starred });

function uniqueName(e: unknown): never {
	if (String(e).includes('UNIQUE')) throw new HttpError(409, 'conflict', 'You already have a filter with that name');
	throw e;
}

implement('GET /filters', async (c, { session }) => {
	const r = await c.env.DB.prepare('select id, name, query, space_id, starred from saved_filters where user_id = ?1 order by name').bind(session.user.id).all<FilterRow>();
	return { filters: r.results.map(toFilter) };
});

implement('POST /filters', async (c, { body, session }) => {
	const id = crypto.randomUUID();
	await c.env.DB.prepare('insert into saved_filters (id, user_id, space_id, name, query, starred) values (?1, ?2, ?3, ?4, ?5, ?6)')
		.bind(id, session.user.id, body.spaceId ?? null, body.name, body.query, body.starred === false ? 0 : 1)
		.run()
		.catch(uniqueName);
	return { id, name: body.name, query: body.query, spaceId: body.spaceId ?? null, starred: body.starred !== false };
});

implement('PATCH /filters', async (c, { body, session }) => {
	const cur = await c.env.DB.prepare('select id, name, query, space_id, starred from saved_filters where id = ?1 and user_id = ?2').bind(body.id, session.user.id).first<FilterRow>();
	if (!cur) throw notFound('Filter not found');
	const next = { ...toFilter(cur), ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) } as SavedFilter;
	await c.env.DB.prepare(
		"update saved_filters set name = ?1, query = ?2, space_id = ?3, starred = ?4, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where id = ?5 and user_id = ?6"
	)
		.bind(next.name, next.query, next.spaceId, next.starred ? 1 : 0, body.id, session.user.id)
		.run()
		.catch(uniqueName);
	return next;
});

implement('DELETE /filters', async (c, { body, session }) => {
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
	events: ['assigned', 'status_changed', 'commented', 'mentioned', 'sprint_started'],
	mutedSpaces: [],
	onlyMyItems: false
};

implement('GET /me/notification-prefs', async (c, { session }) => {
	const r = await c.env.DB.prepare('select push_enabled, events, muted_spaces, only_my_items from notification_prefs where user_id = ?1')
		.bind(session.user.id)
		.first<{ push_enabled: number; events: string; muted_spaces: string; only_my_items: number }>();
	if (!r) return DEFAULT_PREFS;
	return { pushEnabled: !!r.push_enabled, events: JSON.parse(r.events), mutedSpaces: JSON.parse(r.muted_spaces), onlyMyItems: !!r.only_my_items };
});

implement('PUT /me/notification-prefs', async (c, { body, session }) => {
	await c.env.DB.prepare(
		`insert into notification_prefs (user_id, push_enabled, events, muted_spaces, only_my_items) values (?1, ?2, ?3, ?4, ?5)
		 on conflict (user_id) do update set push_enabled = excluded.push_enabled, events = excluded.events, muted_spaces = excluded.muted_spaces,
		   only_my_items = excluded.only_my_items, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
	)
		.bind(session.user.id, body.pushEnabled ? 1 : 0, JSON.stringify(body.events), JSON.stringify(body.mutedSpaces), body.onlyMyItems ? 1 : 0)
		.run();
	return body;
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
