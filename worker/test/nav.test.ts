import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import { seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const noGitHub = () => {
	const spy = vi.fn(() => Promise.reject(new Error('no GitHub call expected')));
	vi.stubGlobal('fetch', spy);
	return spy;
};
const getJson = async <T>(path: string, cookie: string) => (await (await call(path, { cookie })).json()) as T;

describe('stars (D1)', () => {
	it('star a space and an item, list newest first, unstar; never someone else', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const spy = noGitHub();

		const s1 = await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'space', targetId: sid, spaceId: sid, title: 'App' }) });
		expect(s1.status).toBe(200);
		expect(await s1.json()).toMatchObject({ kind: 'space', targetId: sid, key: null, title: 'App' });
		const s2 = await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'item', targetId: 'I_1', spaceId: sid, key: 'APP-1', title: 'First' }) });
		expect(await s2.json()).toMatchObject({ kind: 'item', key: 'APP-1' });
		// Starring again refreshes the stored title, no duplicate.
		await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'item', targetId: 'I_1', spaceId: sid, key: 'APP-1', title: 'Renamed' }) });
		const list = await getJson<{ stars: { kind: string; title: string }[] }>('/api/me/stars', cookie);
		expect(list.stars).toHaveLength(2);
		expect(list.stars.find((s) => s.kind === 'item')!.title).toBe('Renamed');

		const other = await signIn('mallory');
		expect((await getJson<{ stars: unknown[] }>('/api/me/stars', other.cookie)).stars).toEqual([]);
		await call('/api/me/stars', { method: 'DELETE', cookie: other.cookie, body: json({ kind: 'item', targetId: 'I_1' }) });
		expect((await getJson<{ stars: unknown[] }>('/api/me/stars', cookie)).stars).toHaveLength(2);

		expect((await call('/api/me/stars', { method: 'DELETE', cookie, body: json({ kind: 'item', targetId: 'I_1' }) })).status).toBe(204);
		expect((await getJson<{ stars: { kind: string }[] }>('/api/me/stars', cookie)).stars.map((s) => s.kind)).toEqual(['space']);
		expect(spy).not.toHaveBeenCalled();
	});

	it('refuses an unknown space, a space star pointing elsewhere, and needs the X-Boardapp header', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		noGitHub();
		expect((await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'space', targetId: 'nope', spaceId: 'nope' }) })).status).toBe(404);
		expect((await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'space', targetId: 'other', spaceId: sid }) })).status).toBe(400);
		expect((await call('/api/me/stars', { method: 'PUT', cookie, csrf: false, body: json({ kind: 'space', targetId: sid, spaceId: sid }) })).status).toBe(403);
	});

	it('stars go when the space is removed (cascade)', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		noGitHub();
		await call('/api/me/stars', { method: 'PUT', cookie, body: json({ kind: 'space', targetId: sid, spaceId: sid }) });
		await env.DB.prepare('delete from spaces where id = ?1').bind(sid).run();
		expect((await getJson<{ stars: unknown[] }>('/api/me/stars', cookie)).stars).toEqual([]);
	});
});

interface F {
	id: string;
	name: string;
	description?: string | null;
	access?: string;
	owner?: string;
	starred: boolean;
	viewers?: string[];
	editors?: string[];
}

describe('saved filters: description, viewers and editors', () => {
	it('the owner saves a description and shares; viewers run it, editors change it, only the owner shares or deletes', async () => {
		const alice = await signIn('alice');
		const bob = await signIn('bob');
		const carol = await signIn('Carol');
		noGitHub();

		const created = await call('/api/filters', {
			method: 'POST',
			cookie: alice.cookie,
			body: json({ name: 'Open bugs', query: 'type = Bug', spaceId: null, description: '  Triage list  ', viewers: ['bob', 'alice'], editors: ['carol'] })
		});
		expect(created.status).toBe(200);
		const f = (await created.json()) as F;
		expect(f).toMatchObject({ description: 'Triage list', access: 'owner', owner: 'alice', viewers: ['bob'], editors: ['carol'] });

		// Bob sees it as a viewer (not starred for him, no share lists); Carol (login case differs) as an editor.
		const bobs = await getJson<{ filters: F[] }>('/api/filters', bob.cookie);
		expect(bobs.filters).toHaveLength(1);
		expect(bobs.filters[0]).toMatchObject({ id: f.id, access: 'view', owner: 'alice', starred: false, description: 'Triage list' });
		expect(bobs.filters[0]!.viewers).toBeUndefined();
		expect((await getJson<{ filters: F[] }>('/api/filters', carol.cookie)).filters[0]!.access).toBe('edit');

		// Viewer: cannot change. Editor: may change name, description and query, not stars or shares.
		expect((await call('/api/filters', { method: 'PATCH', cookie: bob.cookie, body: json({ id: f.id, name: 'Mine now' }) })).status).toBe(403);
		const edited = await call('/api/filters', { method: 'PATCH', cookie: carol.cookie, body: json({ id: f.id, name: 'Bugs to triage', description: 'Weekly' }) });
		expect(edited.status).toBe(200);
		expect(await edited.json()).toMatchObject({ name: 'Bugs to triage', description: 'Weekly', access: 'edit' });
		expect((await call('/api/filters', { method: 'PATCH', cookie: carol.cookie, body: json({ id: f.id, editors: ['carol', 'bob'] }) })).status).toBe(403);
		expect((await call('/api/filters', { method: 'PATCH', cookie: carol.cookie, body: json({ id: f.id, starred: false }) })).status).toBe(403);

		// Someone it is not shared with gets 404.
		const eve = await signIn('eve');
		expect((await call('/api/filters', { method: 'PATCH', cookie: eve.cookie, body: json({ id: f.id, name: 'x' }) })).status).toBe(404);

		// Non-owners cannot delete; the owner removes the shares and then the filter.
		await call('/api/filters', { method: 'DELETE', cookie: carol.cookie, body: json({ id: f.id }) });
		expect((await getJson<{ filters: F[] }>('/api/filters', alice.cookie)).filters).toHaveLength(1);
		const unshared = (await (await call('/api/filters', { method: 'PATCH', cookie: alice.cookie, body: json({ id: f.id, viewers: [], editors: [] }) })).json()) as F;
		expect(unshared).toMatchObject({ viewers: [], editors: [], name: 'Bugs to triage' });
		expect((await getJson<{ filters: F[] }>('/api/filters', bob.cookie)).filters).toEqual([]);
		expect((await call('/api/filters', { method: 'DELETE', cookie: alice.cookie, body: json({ id: f.id }) })).status).toBe(204);
		expect((await getJson<{ filters: F[] }>('/api/filters', alice.cookie)).filters).toEqual([]);
	});

	it('a login in both lists is an editor; bad logins are refused', async () => {
		const alice = await signIn('alice');
		noGitHub();
		const r = (await (await call('/api/filters', { method: 'POST', cookie: alice.cookie, body: json({ name: 'Both', query: 'x', spaceId: null, viewers: ['bob'], editors: ['bob'] }) })).json()) as F;
		expect(r).toMatchObject({ viewers: [], editors: ['bob'] });
		const bad = await call('/api/filters', { method: 'POST', cookie: alice.cookie, body: json({ name: 'Bad', query: 'x', spaceId: null, viewers: ['not a login!'] }) });
		expect(bad.status).toBe(400);
		const long = await call('/api/filters', { method: 'POST', cookie: alice.cookie, body: json({ name: 'Long', query: 'x', spaceId: null, description: 'x'.repeat(501) }) });
		expect(long.status).toBe(400);
	});
});

describe('GET /spaces/:sid/attachments', () => {
	it('lists the attachment files of every repository from one tree read each, joined to issue numbers', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_api', 'acme/api')").bind(sid).run();
		const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
		const gh = mockGitHub()
			.on('GET', '/repos/acme/web/git/trees/boardapp-attachments', {
				truncated: false,
				tree: [
					{ path: 'items', type: 'tree' },
					{ path: 'items/4', type: 'tree' },
					{ path: `items/4/${uuid}-shot.png`, type: 'blob', size: 2048 },
					{ path: 'items/4/README.md', type: 'blob', size: 10 },
					{ path: `other/${uuid}-x.txt`, type: 'blob', size: 1 }
				]
			})
			.on('GET', '/repos/acme/api/git/trees/boardapp-attachments', new Response('{"message":"Not Found"}', { status: 404 }));
		const res = await call(`/api/spaces/${sid}/attachments`, { cookie });
		expect(res.status).toBe(200);
		const body = (await res.json()) as { attachments: { name: string; repo: string; number: number; kind: string; size: number }[]; partial: boolean };
		expect(body.partial).toBe(false);
		expect(body.attachments).toEqual([expect.objectContaining({ name: 'shot.png', repo: 'acme/web', number: 4, kind: 'image', size: 2048 })]);
		expect(gh.ops().sort()).toEqual(['GET /repos/acme/api/git/trees/boardapp-attachments', 'GET /repos/acme/web/git/trees/boardapp-attachments']);
	});

	it('marks a truncated tree as partial, and an unknown space is a 404', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().on('GET', '/repos/acme/web/git/trees/boardapp-attachments', { truncated: true, tree: [] });
		expect(((await (await call(`/api/spaces/${sid}/attachments`, { cookie })).json()) as { partial: boolean }).partial).toBe(true);
		expect((await call('/api/spaces/nope/attachments', { cookie })).status).toBe(404);
	});
});
