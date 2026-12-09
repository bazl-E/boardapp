import { describe, expect, it } from 'vitest';
import { createApiClient, type Item, type StatusOption, type Version } from '@boardapp/shared';
import { componentCounts, isOverdue, progressWidths, sortVersions, versionProgress } from '../src/lib/releases/progress';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';

const statuses: StatusOption[] = [
	{ id: 't', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'p', name: 'Doing', color: 'BLUE', category: 'inprogress' },
	{ id: 'd', name: 'Done', color: 'GREEN', category: 'done' }
];
const item = (o: Partial<Item>): Item =>
	({
		id: Math.random().toString(36),
		milestone: 'v1',
		statusId: 't',
		state: 'OPEN',
		labels: [],
		...o
	}) as Item;
const v = (o: Partial<Version>): Version => ({ title: 'v', state: 'open', dueOn: null, milestones: [], ...o });

describe('version progress', () => {
	it('counts items of the version by status category; closed items are done', () => {
		const items = [
			item({ statusId: 't' }),
			item({ statusId: 'p' }),
			item({ statusId: 'd' }),
			item({ statusId: 't', state: 'CLOSED' }),
			item({ statusId: null }),
			item({ statusId: 'gone' }),
			item({ milestone: 'v2', statusId: 'd' })
		];
		expect(versionProgress(items, 'v1', statuses)).toEqual({ total: 6, done: 2, inprogress: 1, todo: 3 });
		expect(versionProgress(items, 'none', statuses).total).toBe(0);
	});

	it('bar widths add up to 100 and are zero without items', () => {
		const w = progressWidths({ total: 3, done: 1, inprogress: 1, todo: 1 });
		expect(w.done + w.inprogress + w.todo).toBe(100);
		expect(progressWidths({ total: 0, done: 0, inprogress: 0, todo: 0 })).toEqual({ done: 0, inprogress: 0, todo: 0 });
	});

	it('overdue only for unreleased versions past their date', () => {
		expect(isOverdue(v({ dueOn: '2026-12-01' }), '2026-12-09')).toBe(true);
		expect(isOverdue(v({ dueOn: '2026-12-09' }), '2026-12-09')).toBe(false);
		expect(isOverdue(v({ dueOn: '2026-12-01', state: 'closed' }), '2026-12-09')).toBe(false);
		expect(isOverdue(v({ dueOn: null }), '2026-12-09')).toBe(false);
	});

	it('sorts unreleased by due date (undated last), then released newest first', () => {
		const list = [v({ title: 'a', state: 'closed', dueOn: '2026-01-01' }), v({ title: 'b' }), v({ title: 'c', dueOn: '2026-12-20' }), v({ title: 'd', state: 'closed', dueOn: '2026-06-01' })];
		expect(sortVersions(list).map((x) => x.title)).toEqual(['c', 'b', 'd', 'a']);
	});

	it('counts items per component label, case-insensitively', () => {
		const m = componentCounts([item({ labels: [{ name: 'component:API', color: 'x' }] }), item({ labels: [{ name: 'component:api', color: 'x' }, { name: 'bug', color: 'x' }] })]);
		expect(m.get('api')).toBe(2);
	});
});

describe('versions and components on the mock', () => {
	const sid = 'sp_app';
	const setup = () => createApiClient(createMockFetch(new MockServer(), { latency: 0 }), { validate: true });

	it('create, rename (items follow), release and delete a version', async () => {
		const api = setup();
		await api('POST /spaces/:sid/versions', { params: { sid }, body: { title: 'v9', dueOn: '2027-01-10' } });
		expect((await api('GET /spaces/:sid/versions', { params: { sid } })).versions.map((x) => x.title)).toContain('v9');
		await api('PATCH /spaces/:sid/versions', { params: { sid }, body: { title: 'v0.1', newTitle: 'v0.1.0', state: 'closed' } });
		const items = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		expect(items.some((i) => i.milestone === 'v0.1.0')).toBe(true);
		expect(items.some((i) => i.milestone === 'v0.1')).toBe(false);
		await api('DELETE /spaces/:sid/versions', { params: { sid }, body: { title: 'v0.1.0' } });
		const after = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		expect(after.some((i) => i.milestone === 'v0.1.0')).toBe(false);
		await expect(api('POST /spaces/:sid/versions', { params: { sid }, body: { title: 'v9' } })).rejects.toMatchObject({ status: 409 });
	});

	it('create, rename and delete a component', async () => {
		const api = setup();
		await api('POST /spaces/:sid/components', { params: { sid }, body: { name: 'Web', lead: 'riya-k' } });
		let list = (await api('GET /spaces/:sid/components', { params: { sid } })).components;
		expect(list.find((c) => c.name === 'Web')).toMatchObject({ lead: 'riya-k' });
		await api('PATCH /spaces/:sid/components', { params: { sid }, body: { name: 'auth', newName: 'accounts' } });
		const items = (await api('GET /spaces/:sid/items', { params: { sid }, query: {} })).items;
		expect(items.some((i) => i.labels.some((l) => l.name === 'component:auth'))).toBe(false);
		await api('DELETE /spaces/:sid/components', { params: { sid }, body: { name: 'Web' } });
		list = (await api('GET /spaces/:sid/components', { params: { sid } })).components;
		expect(list.map((c) => c.name)).toContain('accounts');
		expect(list.map((c) => c.name)).not.toContain('Web');
	});
});
