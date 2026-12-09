import { describe, expect, it } from 'vitest';
import { createApiClient, type Item, type ItemRef } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installItemMock } from '../src/lib/item/mock';
import { CHILD_COLUMNS, childColumnsKey, childRows, doneCount, loadChildColumns, sortChildren, toggleChildColumn } from '../src/lib/item/childTable';
import { moveTargets, roleFor } from '../src/lib/item/moveRules';
import { cleanRules, parseLogins } from '../src/lib/item/workflowRules';

const sid = 'sp_app';
function setup() {
	const server = new MockServer();
	installItemMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}

describe('child item table', () => {
	it('loads the saved columns per user, keeps the required ones and the table order', () => {
		expect(childColumnsKey('alex-dev')).toBe('boardapp:child-columns:alex-dev');
		expect(loadChildColumns(null)).toEqual(['key', 'title', 'status', 'assignee', 'priority']);
		expect(loadChildColumns('["sprint","points","nope"]')).toEqual(['key', 'title', 'points', 'sprint']);
		expect(loadChildColumns('{bad')).toEqual(loadChildColumns(null));
		expect(toggleChildColumn(['key', 'title', 'status'], 'sprint')).toEqual(['key', 'title', 'status', 'sprint']);
		expect(toggleChildColumn(['key', 'title', 'status'], 'status')).toEqual(['key', 'title']);
		expect(toggleChildColumn(['key', 'title'], 'key')).toEqual(['key', 'title']);
		expect(CHILD_COLUMNS.map((c) => c.id)).toEqual(['key', 'title', 'status', 'assignee', 'priority', 'points', 'sprint']);
	});

	it('builds rows from the loaded items, sorts them, and counts done ones', async () => {
		const { api } = setup();
		const space = await api('GET /spaces/:sid', { params: { sid } });
		const all = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items as Item[];
		const [a, b] = all.filter((x) => x.priorityId).slice(0, 2);
		const refs: ItemRef[] = [
			{ id: a!.id, key: a!.key, number: a!.number, repoName: a!.repoName, title: 'zeta', state: 'OPEN', type: a!.type, statusId: a!.statusId },
			{ id: b!.id, key: b!.key, number: b!.number, repoName: b!.repoName, title: 'alpha', state: 'CLOSED', type: b!.type, statusId: b!.statusId },
			{ id: 'I_gone', key: 'APP-999', number: 999, repoName: 'acme/app', title: 'not loaded', state: 'OPEN', type: 'Task', statusId: null }
		];
		const rows = childRows(refs, all);
		expect(rows.map((r) => r.loaded)).toEqual([true, true, false]);
		expect(rows[0]!.title).toBe(a!.title);
		expect(rows.map((r) => r.position)).toEqual([0, 1, 2]);
		expect(sortChildren(rows, null, space).map((r) => r.key)).toEqual(refs.map((r) => r.key));
		expect(sortChildren(rows, { col: 'key', dir: 'desc' }, space)[0]!.key).toBe('APP-999');
		// Empty values go last in both directions.
		expect(sortChildren(rows, { col: 'priority', dir: 'asc' }, space).at(-1)!.key).toBe('APP-999');
		expect(sortChildren(rows, { col: 'priority', dir: 'desc' }, space).at(-1)!.key).toBe('APP-999');
		const done = new Set(space.statuses.filter((s) => s.category === 'done').map((s) => s.id));
		expect(doneCount([{ state: 'CLOSED', statusId: null }, { state: 'OPEN', statusId: [...done][0]! }, { state: 'OPEN', statusId: null }], done)).toBe(2);
	});
});

describe('workflow rules in the app', () => {
	it('settings helpers: logins from text, and only rules that do something are saved', () => {
		expect(parseLogins('@sam, kim  sam bad_name! riya-k')).toEqual(['sam', 'kim', 'riya-k']);
		expect(
			cleanRules([
				{ id: 'a', from: '*', to: 's1', require: [], assign: null, allow: null },
				{ id: 'b', from: 's1', to: 's1', require: ['comment'] },
				{ id: 'c', from: '*', to: 's2', require: ['comment'], assign: { kind: 'user', login: '' }, allow: null, types: [] },
				{ id: 'd', from: 's1', to: 's2', assign: { kind: 'mover', login: 'x' }, allow: { roles: ['admin'], users: [] } }
			])
		).toEqual([
			{ id: 'c', from: '*', to: 's2', require: ['comment'] },
			{ id: 'd', from: 's1', to: 's2', assign: { kind: 'mover' }, allow: { roles: ['admin'], users: [] } }
		]);
	});

	it('move targets leave out moves a rule keeps from me; the role comes from the repository', async () => {
		const { server, api } = setup();
		const s = server.spaces.get(sid)!;
		const it = s.items.find((x) => x.statusId)!;
		s.repos.find((r) => r.id === it.repo)!.viewerPermission = 'WRITE';
		const other = s.statuses.find((x) => x.id !== it.statusId)!;
		s.config.workflow.rules = [{ id: 'r', from: '*', to: other.id, allow: { roles: ['admin'], users: ['kim'] } }];
		const space = await api('GET /spaces/:sid', { params: { sid } });
		expect(roleFor(space, it)).toBe('write');
		const t = moveTargets(space, it, 'alex-dev');
		expect(t !== 'all' && t.has(other.id)).toBe(false);
		expect(t !== 'all' && t.has(it.statusId!)).toBe(true);
		const k = moveTargets(space, it, 'kim');
		expect(k !== 'all' && k.has(other.id)).toBe(true);
	});

	it('mock: refuses, asks for fields, then assigns and comments on the move', async () => {
		const { server, api } = setup();
		const s = server.spaces.get(sid)!;
		const it = s.items.find((x) => x.repo === 'R_app' && x.statusId && x.state === 'OPEN')!;
		it.assignees = [];
		const to = s.statuses.find((x) => x.id !== it.statusId && x.category !== 'done')!;
		s.config.workflow.rules = [{ id: 'r', from: '*', to: to.id, require: ['comment'], assign: { kind: 'mover' } }];
		const move = (body: object) => api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'status', value: to.id, ...body } });
		await expect(move({})).rejects.toMatchObject({ status: 409, code: 'workflow_fields' });
		const out = await move({ transition: { comment: 'Picking this up' } });
		expect(out.statusId).toBe(to.id);
		expect(out.assignees.map((a) => a.login)).toEqual(['alex-dev']);
		const comments = (await api('GET /items/:iid/comments', { params: { iid: it.id }, query: {} })).items;
		expect(comments.at(-1)!.body).toBe('Picking this up');

		s.config.workflow.rules = [{ id: 'r', from: '*', to: it.statusId === to.id ? s.statuses[0]!.id : s.statuses[0]!.id, allow: { roles: ['maintain'], users: [] } }];
		const back = s.config.workflow.rules[0]!.to;
		if (back !== it.statusId) {
			await expect(api('POST /items/:iid/rank', { params: { iid: it.id }, body: { sid, afterItemId: null, statusOptionId: back } })).rejects.toMatchObject({ status: 409, code: 'workflow_forbidden' });
			const b = await api('POST /batch', { body: { sid, ops: [{ op: 'field', itemId: it.id, write: { field: 'status', value: back } }, { op: 'labels', itemId: it.id, add: ['x'], remove: [] }] } });
			expect(b.results.map((r) => r.ok)).toEqual([false, true]);
			expect(b.results[0]!.error).toContain('Only maintain role can move');
		}
	});
});
