import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/server';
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
	it('reactions add up on the comment', async () => {
		const { api } = setup();
		const items = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		const iid = items[0]!.id;
		const c = await api('POST /items/:iid/comments', { params: { iid }, body: { sid, body: 'hello' } });
		await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content: 'ROCKET' } });
		await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content: 'ROCKET' } });
		const list = await api('GET /items/:iid/comments', { params: { iid }, query: {} });
		expect(list.items.find((x) => x.id === c.id)!.reactions).toEqual({ ROCKET: 2 });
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
