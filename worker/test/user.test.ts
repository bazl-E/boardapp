import { env } from 'cloudflare:test';
import { routes } from '@boardapp/shared/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import { implementedRoutes } from '../src/routes';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';
import { decodeConfig } from '@boardapp/shared/config';

afterEach(() => vi.unstubAllGlobals());

describe('contract', () => {
	it('every route in shared/api has a handler', () => {
		const missing = Object.keys(routes).filter((k) => !implementedRoutes().includes(k as never));
		expect(missing).toEqual([]);
	});
});

describe('user data (D1)', () => {
	it('saved filters: create, duplicate name 409, patch, list, delete', async () => {
		const { cookie } = await signIn();
		const a = await call('/api/filters', { method: 'POST', cookie, body: json({ name: 'Mine', query: 'assignee = currentUser()', spaceId: null }) });
		expect(a.status).toBe(200);
		const f = (await a.json()) as { id: string; starred: boolean };
		expect(f.starred).toBe(true);
		const dup = await call('/api/filters', { method: 'POST', cookie, body: json({ name: 'Mine', query: 'x', spaceId: null }) });
		expect(dup.status).toBe(409);
		const p = await call('/api/filters', { method: 'PATCH', cookie, body: json({ id: f.id, starred: false }) });
		expect(await p.json()).toMatchObject({ name: 'Mine', starred: false });
		const other = await signIn('mallory');
		expect(((await (await call('/api/filters', { cookie: other.cookie })).json()) as { filters: unknown[] }).filters).toEqual([]);
		await call('/api/filters', { method: 'DELETE', cookie, body: json({ id: f.id }) });
		expect(((await (await call('/api/filters', { cookie })).json()) as { filters: unknown[] }).filters).toEqual([]);
	});

	it('notifications: page, unread count, mark read', async () => {
		const { cookie, userId } = await signIn();
		for (let i = 0; i < 3; i++)
			await env.DB.prepare("insert into notifications (id, user_id, issue_node_id, issue_key, kind, actor_login, summary, created_at) values (?1, ?2, 'I_1', 'APP-1', 'commented', 'bob', 'hi', ?3)")
				.bind(`n${i}-${userId}`, userId, `2026-12-0${i + 1}T00:00:00.000Z`)
				.run();
		const res = await call('/api/notifications', { cookie });
		const d = (await res.json()) as { items: { id: string }[]; unread: number; cursor: string | null };
		expect(d.items.map((x) => x.id.split('-')[0])).toEqual(['n2', 'n1', 'n0']);
		expect(d.unread).toBe(3);
		await call('/api/notifications/read', { method: 'POST', cookie, body: json({ ids: [d.items[0]!.id] }) });
		expect(((await (await call('/api/notifications', { cookie })).json()) as { unread: number }).unread).toBe(2);
		await call('/api/notifications/read', { method: 'POST', cookie, body: json({ all: true }) });
		expect(((await (await call('/api/notifications', { cookie })).json()) as { unread: number }).unread).toBe(0);
	});

	it('notification prefs default and round-trip; push subscription upsert', async () => {
		const { cookie, userId } = await signIn();
		const d = await (await call('/api/me/notification-prefs', { cookie })).json();
		expect(d).toMatchObject({ pushEnabled: true, onlyMyItems: false });
		const prefs = { pushEnabled: false, events: ['assigned'], mutedSpaces: ['s1'], onlyMyItems: true };
		await call('/api/me/notification-prefs', { method: 'PUT', cookie, body: json(prefs) });
		// githubChanges left out keeps its value (on by default).
		expect(await (await call('/api/me/notification-prefs', { cookie })).json()).toEqual({ ...prefs, githubChanges: true });
		const sub = { endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`, keys: { p256dh: 'k', auth: 'a' } };
		await call('/api/push/subscriptions', { method: 'POST', cookie, body: json(sub) });
		await call('/api/push/subscriptions', { method: 'POST', cookie, body: json({ ...sub, keys: { p256dh: 'k2', auth: 'a' } }) });
		const n = await env.DB.prepare('select count(*) as n, max(p256dh) as k from push_subscriptions where user_id = ?1').bind(userId).first<{ n: number; k: string }>();
		expect(n).toEqual({ n: 1, k: 'k2' });
	});

	it('REV-22: a push endpoint is never taken over by another account, and only push services are accepted', async () => {
		const a = await signIn('pa');
		const b = await signIn('pb');
		const endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;
		const body = (k: string) => json({ endpoint, keys: { p256dh: k, auth: 'x' } });
		expect((await call('/api/push/subscriptions', { method: 'POST', cookie: a.cookie, body: body('ka') })).status).toBe(200);
		expect((await call('/api/push/subscriptions', { method: 'POST', cookie: b.cookie, body: body('kb') })).status).toBe(409);
		const row = await env.DB.prepare('select user_id, p256dh from push_subscriptions where endpoint = ?1').bind(endpoint).first<{ user_id: string; p256dh: string }>();
		expect(row).toEqual({ user_id: a.userId, p256dh: 'ka' });
		const evil = await call('/api/push/subscriptions', { method: 'POST', cookie: a.cookie, body: json({ endpoint: 'https://internal.example/hook', keys: { p256dh: 'k', auth: 'a' } }) });
		expect(evil.status).toBe(400);
	});

	it('REV-17: notifications carry the route segment of multi-repo keys', async () => {
		const { cookie, userId } = await signIn();
		await env.DB.prepare("insert into notifications (id, user_id, issue_node_id, issue_key, kind, actor_login, summary, created_at) values (?1, ?2, 'I_9', 'APP-api-7', 'commented', 'bob', 'x', ?3)")
			.bind(crypto.randomUUID(), userId, new Date().toISOString())
			.run();
		const d = (await (await call('/api/notifications', { cookie })).json()) as { items: { route: string | null; number: number }[] };
		expect(d.items[0]).toMatchObject({ route: 'api-7', number: 7 });
	});

	it('REV-01: watching an issue the caller cannot read on GitHub (or not in the space) is a 404', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project(), issues: [null] }, { project: project(), issues: [{ ...issue(2), projectItems: { nodes: [] } }] });
		expect((await call('/api/items/I_secret/watch', { method: 'PUT', cookie, body: json({ sid }) })).status).toBe(404);
		expect((await call('/api/items/I_2/watch', { method: 'PUT', cookie, body: json({ sid }) })).status).toBe(404);
		const w = await env.DB.prepare('select count(*) as n from watches where user_id = ?1').bind(userId).first<{ n: number }>();
		expect(w!.n).toBe(0);
	});

	it('watch is stored per user and DELETE /me removes the user rows', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project(), issues: [issue(1)] });
		expect((await call('/api/items/I_1/watch', { method: 'PUT', cookie, body: json({ sid }) })).status).toBe(200);
		const w = await env.DB.prepare('select count(*) as n from watches where user_id = ?1').bind(userId).first<{ n: number }>();
		expect(w!.n).toBe(1);
		mockGitHub().on('DELETE', /^\/applications\/test\/grant/, new Response(null, { status: 204 }));
		const del = await call('/api/me', { method: 'DELETE', cookie, body: json({ confirm: true }) });
		expect(del.status).toBe(204);
		const u = await env.DB.prepare('select count(*) as n from users where id = ?1').bind(userId).first<{ n: number }>();
		expect(u!.n).toBe(0);
		const sp = await env.DB.prepare('select created_by from spaces where id = ?1').bind(sid).first<{ created_by: string | null }>();
		expect(sp!.created_by).toBeNull();
		expect((await call('/api/me', { cookie })).status).toBe(401);
	});
});

describe('versions and components', () => {
	it('versions group milestones by title across repos', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_2', 'acme/api')").bind(sid).run();
		mockGitHub()
			.on('GET', '/repos/acme/web/milestones', [{ node_id: 'M1', number: 1, title: 'v1', description: null, due_on: '2026-12-20T08:00:00Z', state: 'closed' }])
			.on('GET', '/repos/acme/api/milestones', [{ node_id: 'M2', number: 4, title: 'v1', description: null, due_on: null, state: 'open' }]);
		const res = await call(`/api/spaces/${sid}/versions`, { cookie });
		const d = (await res.json()) as { versions: { title: string; state: string; dueOn: string; milestones: unknown[] }[] };
		expect(d.versions).toHaveLength(1);
		expect(d.versions[0]).toMatchObject({ title: 'v1', state: 'open', dueOn: '2026-12-20' });
		expect(d.versions[0]!.milestones).toHaveLength(2);
	});

	it('versions merge the same way whichever repo is listed first (ties on created_at)', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		// Same created_at as the seeded repo; acme/api sorts first by name.
		await env.DB.prepare(
			"insert into space_repos (space_id, repo_node_id, repo_full_name, created_at) select ?1, 'R_2', 'acme/api', created_at from space_repos where space_id = ?1"
		)
			.bind(sid)
			.run();
		mockGitHub()
			.on('GET', '/repos/acme/web/milestones', [{ node_id: 'M1', number: 1, title: 'v1', description: 'Web notes', due_on: '2026-12-20T08:00:00Z', state: 'closed' }])
			.on('GET', '/repos/acme/api/milestones', [{ node_id: 'M2', number: 4, title: 'v1', description: null, due_on: null, state: 'open' }]);
		const d = (await (await call(`/api/spaces/${sid}/versions`, { cookie })).json()) as { versions: { title: string; dueOn: string; description: string }[] };
		expect(d.versions[0]).toMatchObject({ title: 'v1', dueOn: '2026-12-20', description: 'Web notes' });
	});

	it('component create makes the label in each repo and stores meta in the config', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: config() });
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.on('POST', '/repos/acme/web/labels', new Response(JSON.stringify({ message: 'already_exists' }), { status: 422 }))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const res = await call(`/api/spaces/${sid}/components`, { method: 'POST', cookie, body: json({ name: 'API', lead: 'alice' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ name: 'API', lead: 'alice' });
		expect(gh.calls.some((c) => c.kind === 'rest' && (c.body as { name: string }).name === 'component:API')).toBe(true);
		expect(decodeConfig(p.readme).components['API']).toMatchObject({ lead: 'alice' });
	});
});
