import { describe, expect, it } from 'vitest';
import { createApiClient, type LiveHint } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';

/** The contract requests (comments hint, item by number, positions, batch items, assignable, label colours) on the mock. */
function setup() {
	const server = new MockServer();
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}
const sid = 'sp_app';

describe('contract requests on the mock', () => {
	it('opens one item by number, and 404s for an unknown number', async () => {
		const { api } = setup();
		const d = await api('GET /spaces/:sid/items/by-number/:n', { params: { sid, n: 12 }, query: {} });
		expect(d.key).toBe('APP-12');
		expect(d.body).toBeTypeOf('string');
		await expect(api('GET /spaces/:sid/items/by-number/:n', { params: { sid, n: 999 }, query: {} })).rejects.toMatchObject({ status: 404 });
	});

	it('rank returns a real position; batch results carry items', async () => {
		const { api } = setup();
		const r = await api('POST /items/:iid/rank', { params: { iid: 'I_19' }, body: { sid, afterItemId: null } });
		expect(r.position).toBeGreaterThanOrEqual(0);
		const b = await api('POST /batch', { body: { sid, ops: [{ op: 'field', itemId: 'I_19', write: { field: 'points', value: 8 } }] } });
		expect(b.results[0]).toMatchObject({ ok: true, item: { id: 'I_19', points: 8 } });
	});

	it('members carry the assignable flag; labels without a colour get one', async () => {
		const { api } = setup();
		const { users } = await api('GET /spaces/:sid/members', { params: { sid }, query: {} });
		expect(users.some((u) => u.assignable === false)).toBe(true);
		expect(users.filter((u) => u.assignable).length).toBeGreaterThan(0);
		const { labels } = await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name: 'fresh-label' }] } });
		const made = labels.find((l) => l.name === 'fresh-label')!;
		expect(made.color).toMatch(/^[0-9a-f]{6}$/);
		expect(made.color).not.toBe('ededed');
	});

	it('comment changes emit comments hints', async () => {
		const { server, api } = setup();
		const got: LiveHint[] = [];
		const orig = server.emit.bind(server);
		server.emit = (s: string, h: LiveHint) => {
			got.push(h);
			orig(s, h);
		};
		const c = await api('POST /items/:iid/comments', { params: { iid: 'I_12' }, body: { sid, body: 'Hello' } });
		await api('PATCH /comments/:cid', { params: { cid: c.id }, body: { body: 'Hello again', sid, itemId: 'I_12' } });
		await api('DELETE /comments/:cid', { params: { cid: c.id }, query: { sid, itemId: 'I_12' } });
		expect(got.filter((h) => h.t === 'comments').map((h) => (h as { itemId: string }).itemId)).toEqual(['I_12', 'I_12', 'I_12']);
	});

	it('priorities: one left out without deletes is a 409; named in deletes it goes (REV-08)', async () => {
		const { api, server } = setup();
		const cur = server.spaces.get(sid)!.priorities;
		const keep = cur.slice(1).map((p) => ({ id: p.id, name: p.name, color: p.color }));
		await expect(api('PUT /spaces/:sid/priorities', { params: { sid }, body: { options: keep } })).rejects.toMatchObject({ status: 409, code: 'conflict' });
		const r = await api('PUT /spaces/:sid/priorities', { params: { sid }, body: { options: keep, deletes: [cur[0]!.id] } });
		expect(r.priorities.length).toBe(cur.length - 1);
	});

	it('create space: a used key (any case) is a 409 with details.key (REV-23)', async () => {
		const { api } = setup();
		const err = await api('POST /spaces', { body: { name: 'Again', key: 'APP', owner: 'alex-dev', repoIds: ['R_web'], template: 'kanban' } }).catch((e) => e);
		expect(err).toMatchObject({ status: 409, details: { key: 'APP' } });
	});
});
