import { describe, expect, it } from 'vitest';
import type { Item } from '../src/domain';
import { filterItems, weekRange } from '../src/filters';

const NOW = new Date('2026-12-09T12:00:00Z'); // a Wednesday
let n = 0;
const mk = (p: Partial<Item>): Item => ({
	id: `I${++n}`,
	projectItemId: `PI${n}`,
	repo: 'R1',
	repoName: 'o/web',
	number: n,
	key: `APP-${n}`,
	title: `Item ${n}`,
	type: 'Task',
	statusId: 's1',
	priorityId: null,
	sprintId: null,
	points: null,
	dueDate: null,
	assignees: [],
	labels: [],
	milestone: null,
	parentId: null,
	subIssues: { total: 0, completed: 0 },
	flagged: false,
	state: 'OPEN',
	stateReason: null,
	position: n,
	updatedAt: '2026-12-01T00:00:00Z',
	...p
});

const a = mk({ title: 'Login page', assignees: [{ login: 'ann' }], type: 'Story', priorityId: 'p1', labels: [{ name: 'component:Auth', color: 'fff' }], sprintId: 'sp1', dueDate: '2026-12-08' });
const b = mk({ title: 'Crash on start', assignees: [{ login: 'Bob' }], type: 'Bug', labels: [{ name: 'flagged', color: 'f00' }], milestone: 'v1.0', parentId: a.id, dueDate: '2026-12-13', updatedAt: '2026-12-09T08:00:00Z' });
const c = mk({ title: 'Docs', statusId: 's2' });
const all = [a, b, c];
const ctx = { me: 'bob', now: NOW };
const keys = (l: Item[]) => l.map((i) => i.id);

describe('filters', () => {
	it('empty filter returns everything', () => {
		expect(filterItems(all, {}, ctx)).toBe(all);
	});
	it('text matches title and key', () => {
		expect(keys(filterItems(all, { text: 'login' }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { text: c.key.toLowerCase() }, ctx))).toEqual([c.id]);
	});
	it('assignees with me and unassigned', () => {
		expect(keys(filterItems(all, { assignees: ['me'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { assignees: ['unassigned', 'ann'] }, ctx))).toEqual([a.id, c.id]);
	});
	it('type, label, priority, status', () => {
		expect(keys(filterItems(all, { types: ['bug'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { labels: ['FLAGGED'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { priorities: ['none'] }, ctx))).toEqual([b.id, c.id]);
		expect(keys(filterItems(all, { statuses: ['s2'] }, ctx))).toEqual([c.id]);
	});
	it('epic, component, version, sprint', () => {
		expect(keys(filterItems(all, { parents: [a.id] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { components: ['auth'] }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { versions: ['v1.0'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { versions: ['none'] }, ctx))).toEqual([a.id, c.id]);
		expect(keys(filterItems(all, { sprints: ['none'] }, ctx))).toEqual([b.id, c.id]);
	});
	it('flagged', () => {
		expect(keys(filterItems(all, { flagged: true }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { flagged: false }, ctx))).toEqual([a.id, c.id]);
	});
	it('due dates', () => {
		expect(weekRange('2026-12-09')).toEqual({ start: '2026-12-07', end: '2026-12-13' });
		expect(keys(filterItems(all, { due: ['overdue'] }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { due: ['thisWeek'] }, ctx))).toEqual([a.id, b.id]);
		expect(keys(filterItems(all, { due: ['none'] }, ctx))).toEqual([c.id]);
	});
	it('recently updated', () => {
		expect(keys(filterItems(all, { recentlyUpdated: true }, ctx))).toEqual([b.id]);
	});
	it('facets are ANDed', () => {
		expect(keys(filterItems(all, { assignees: ['ann', 'bob'], types: ['Bug'] }, ctx))).toEqual([b.id]);
	});
});
