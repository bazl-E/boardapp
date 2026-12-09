import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installItemMock } from '../src/lib/item/mock';
import { REPOS } from '../src/lib/mock/seed';

function setup() {
	const server = new MockServer();
	installItemMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}
const sid = 'sp_app';

describe('item view mock routes', () => {
	it('a reaction counts once per user, and the user can remove it', async () => {
		const { api } = setup();
		const items = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		const iid = items[0]!.id;
		const c = await api('POST /items/:iid/comments', { params: { iid }, body: { sid, body: 'hello' } });
		await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content: 'ROCKET' } });
		await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content: 'ROCKET' } });
		await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content: 'HEART' } });
		const get = async () => (await api('GET /items/:iid/comments', { params: { iid }, query: {} })).items.find((x) => x.id === c.id)!;
		expect((await get()).reactions).toEqual({ ROCKET: 1, HEART: 1 });
		expect((await get()).myReactions).toEqual(['ROCKET', 'HEART']);
		await api('DELETE /comments/:cid/reactions', { params: { cid: c.id }, query: { content: 'ROCKET' } });
		expect((await get()).reactions).toEqual({ HEART: 1 });
		expect((await get()).myReactions).toEqual(['HEART']);
	});

	it('items created without a priority get the space default', async () => {
		const { api } = setup();
		const sp = await api('GET /spaces/:sid', { params: { sid } });
		const def = sp.priorities[1]!.id;
		await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: sp.config.rev, patch: { defaultPriority: def } } });
		const base = { repo: sp.repos[0]!.id, title: 'x', body: '', fields: [] };
		const a = await api('POST /spaces/:sid/items', { params: { sid }, body: { ...base, clientRequestId: crypto.randomUUID() } });
		expect(a.priorityId).toBe(def);
		const other = sp.priorities[0]!.id;
		const b = await api('POST /spaces/:sid/items', { params: { sid }, body: { ...base, fields: [{ field: 'priority', value: other }], clientRequestId: crypto.randomUUID() } });
		expect(b.priorityId).toBe(other);
	});

	it('relates to shows on both items', async () => {
		const { api } = setup();
		const [a, b] = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		await api('POST /items/:iid/relates', { params: { iid: a!.id }, body: { sid, issueId: b!.id } });
		expect((await api('GET /items/:iid', { params: { iid: a!.id }, query: { sid } })).relatedRefs.map((r) => r.id)).toContain(b!.id);
		expect((await api('GET /items/:iid', { params: { iid: b!.id }, query: { sid } })).relatedRefs.map((r) => r.id)).toContain(a!.id);
	});

	it('transfer moves the item to another linked repository and refuses unlinked ones', async () => {
		const { server, api } = setup();
		const it0 = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items[0]!;
		await expect(api('POST /items/:iid/transfer', { params: { iid: it0.id }, body: { sid, repoId: 'R_web' } })).rejects.toMatchObject({ status: 400 });
		server.spaces.get(sid)!.repos.push(structuredClone(REPOS[1]!));
		const moved = await api('POST /items/:iid/transfer', { params: { iid: it0.id }, body: { sid, repoId: 'R_web' } });
		expect(moved.repoName).toBe('acme/web');
		expect(moved.key).toMatch(/^APP-web-\d+$/);
	});
});
