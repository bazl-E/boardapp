import { describe, expect, it } from 'vitest';
import { ApiRequestError, createApiClient, routes, SpaceDetail, Item, ItemDetail, Comment, Sprint } from '@boardapp/shared';
import { z } from 'zod';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';

function setup() {
	const server = new MockServer();
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}
const sid = 'sp_app';

describe('mock API follows the shared contract', () => {
	it('every handler is a real route', () => {
		const server = new MockServer();
		for (const k of Object.keys(server.routes)) expect(routes).toHaveProperty(k);
	});

	it('GET /me, /spaces and the space detail validate', async () => {
		const { api } = setup();
		expect((await api('GET /me')).user.login).toBe('alex-dev');
		const { spaces } = await api('GET /spaces');
		expect(spaces.map((s) => s.key)).toEqual(['APP']);
		const d = await api('GET /spaces/:sid', { params: { sid } });
		expect(SpaceDetail.parse(d).statuses.map((s) => s.name)).toEqual(['To Do', 'In Progress', 'In Review', 'Ready for Testing', 'Done']);
		expect(d.sprints.filter((s) => s.state === 'active')).toHaveLength(1);
	});

	it('seeds 25 items of every type, with parents', async () => {
		const { api } = setup();
		const page = await api('GET /spaces/:sid/items', { params: { sid }, query: {} });
		const items = z.array(Item).parse(page.items);
		expect(items).toHaveLength(25);
		expect(new Set(items.map((i) => i.type))).toEqual(new Set(['Epic', 'Story', 'Task', 'Bug', 'Subtask']));
		expect(items.filter((i) => i.parentId).length).toBeGreaterThan(10);
		expect(items.find((i) => i.key === 'APP-12')!.subIssues).toEqual({ total: 3, completed: 1 });
	});

	it('creates an item with fields and returns a valid Item', async () => {
		const { api } = setup();
		const it = await api('POST /spaces/:sid/items', {
			params: { sid },
			body: { repo: 'R_app', type: 'Bug', title: 'New bug', fields: [{ field: 'priority', value: 'pr_high' }, { field: 'sprint', value: 'it_1' }], labels: ['ux'], clientRequestId: crypto.randomUUID() }
		});
		expect(it.key).toBe('APP-26');
		expect(it.priorityId).toBe('pr_high');
		expect(it.labels.map((l) => l.name)).toEqual(['ux']);
	});

	it('rejects bodies that break the contract', async () => {
		const { api } = setup();
		await expect(api('POST /spaces/:sid/items', { params: { sid }, body: { repo: 'R_app', title: '', clientRequestId: 'x' } })).rejects.toMatchObject({ status: 400, code: 'invalid' });
	});

	it('rank and status: moves the item after another and records history', async () => {
		const { api } = setup();
		const r = await api('POST /items/:iid/rank', { params: { iid: 'I_9' }, body: { sid, afterItemId: 'I_4', statusOptionId: 'st_prog' } });
		expect(r.statusId).toBe('st_prog');
		const list = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		const ids = list.map((i) => i.id);
		expect(ids.indexOf('I_9')).toBe(ids.indexOf('I_4') + 1);
		const d = ItemDetail.parse(await api('GET /items/:iid', { params: { iid: 'I_9' }, query: { sid } }));
		expect(d.timeline.at(-1)).toMatchObject({ from: 'st_todo', to: 'st_prog' });
	});

	it('a done status closes the item and a field write reopens it', async () => {
		const { api } = setup();
		const a = await api('PATCH /items/:iid/fields', { params: { iid: 'I_9' }, body: { sid, field: 'status', value: 'st_done' } });
		expect(a.state).toBe('CLOSED');
		const b = await api('PATCH /items/:iid/fields', { params: { iid: 'I_9' }, body: { sid, field: 'status', value: 'st_todo' } });
		expect(b.state).toBe('OPEN');
	});

	it('comments: add, edit own, cannot edit others', async () => {
		const { api } = setup();
		const c = Comment.parse(await api('POST /items/:iid/comments', { params: { iid: 'I_7' }, body: { sid, body: 'hi @riya-k' } }));
		expect(c.bodyHTML).toContain('@riya-k');
		await api('PATCH /comments/:cid', { params: { cid: c.id }, body: { body: 'edited' } });
		await expect(api('PATCH /comments/:cid', { params: { cid: 'C_1' }, body: { body: 'nope' } })).rejects.toBeInstanceOf(ApiRequestError);
	});

	it('sprints: start conflicts while one is active; complete returns open items', async () => {
		const { api } = setup();
		await expect(api('POST /spaces/:sid/sprints/:spid/start', { params: { sid, spid: 'it_2' }, body: { name: 'S2', start: '2026-12-15', end: '2026-12-28' } })).rejects.toMatchObject({ status: 409 });
		const r = await api('POST /spaces/:sid/sprints/:spid/complete', { params: { sid, spid: 'it_1' }, body: { destination: 'new' } });
		expect(r.openItemIds.length).toBeGreaterThan(0);
		expect(r.target).toBeTruthy();
		expect(Sprint.parse(r.sprint).state).toBe('closed');
		const s = await api('POST /spaces/:sid/sprints/:spid/start', { params: { sid, spid: 'it_2' }, body: { name: 'S2', start: '2026-12-15', end: '2026-12-28' } });
		expect(s.duration).toBe(14);
	});

	it('batch reports per-op results and sometimes asks to slow down', async () => {
		const { api } = setup();
		const res = [];
		for (let i = 0; i < 3; i++) res.push(await api('POST /batch', { body: { sid, ops: [{ op: 'field', itemId: 'I_19', write: { field: 'sprint', value: 'it_2' } }, { op: 'field', itemId: 'nope', write: { field: 'points', value: 1 } }] } }));
		expect(res[0]!.results.map((r) => r.ok)).toEqual([true, false]);
		expect(res[2]!.retryAfter).toBe(1);
	});

	it('config PATCH needs the current rev', async () => {
		const { api } = setup();
		const d = await api('GET /spaces/:sid', { params: { sid } });
		await expect(api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: d.config.rev - 1, patch: {} } })).rejects.toMatchObject({ status: 409 });
		const r = await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: d.config.rev, patch: { name: 'Renamed' } } });
		expect(r.config.rev).toBe(d.config.rev + 1);
	});

	it('signed out answers 401 and failNext simulates a GitHub error', async () => {
		const { api, server } = setup();
		server.failNext = 'POST /items/:iid/rank';
		await expect(api('POST /items/:iid/rank', { params: { iid: 'I_9' }, body: { sid, afterItemId: null } })).rejects.toMatchObject({ status: 502 });
		server.signedIn = false;
		await expect(api('GET /spaces')).rejects.toMatchObject({ status: 401 });
	});

	it('emits live hints on changes', async () => {
		const { api, server } = setup();
		const hints: unknown[] = [];
		server.listeners.add((_s, h) => hints.push(h));
		await api('PATCH /items/:iid/fields', { params: { iid: 'I_9' }, body: { sid, field: 'points', value: 8 } });
		expect(hints).toMatchObject([{ t: 'items', ids: ['I_9'], by: 'alex-dev' }]);
	});
});
