import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { DEFAULT_COLUMNS, encodeSort, loadColumns, makeComparator, nextSort, parseSort, rangeIds, toggleColumn } from '../src/lib/list/columns';

const space = {
	statuses: [
		{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' as const },
		{ id: 'doing', name: 'Doing', color: 'BLUE', category: 'inprogress' as const }
	],
	priorities: [
		{ id: 'hi', name: 'High', color: 'RED' },
		{ id: 'lo', name: 'Low', color: 'GRAY' }
	],
	sprints: []
};

function item(p: Partial<Item>): Item {
	return {
		id: p.id ?? 'x',
		projectItemId: 'p',
		repo: 'r',
		repoName: 'o/r',
		number: 1,
		key: 'APP-1',
		title: 't',
		type: null,
		statusId: null,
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
		position: 0,
		updatedAt: '2026-12-01T00:00:00Z',
		...p
	};
}

const ids = (xs: Item[]) => xs.map((x) => x.id);

describe('list sort', () => {
	const a = item({ id: 'a', number: 3, priorityId: 'lo', points: 5, position: 0, title: 'beta' });
	const b = item({ id: 'b', number: 1, priorityId: 'hi', points: null, position: 1, title: 'Alpha' });
	const c = item({ id: 'c', number: 2, priorityId: null, points: 2, position: 2, title: 'gamma' });

	it('keeps rank order without a sort', () => {
		expect(ids([c, a, b].sort(makeComparator(null, space)))).toEqual(['a', 'b', 'c']);
	});
	it('sorts priority by option order, empty last both ways', () => {
		expect(ids([a, b, c].sort(makeComparator({ col: 'priority', dir: 'asc' }, space)))).toEqual(['b', 'a', 'c']);
		expect(ids([a, b, c].sort(makeComparator({ col: 'priority', dir: 'desc' }, space)))).toEqual(['a', 'b', 'c']);
	});
	it('sorts numbers numerically and text without case', () => {
		expect(ids([a, b, c].sort(makeComparator({ col: 'points', dir: 'desc' }, space)))).toEqual(['a', 'c', 'b']);
		expect(ids([a, b, c].sort(makeComparator({ col: 'title', dir: 'asc' }, space)))).toEqual(['b', 'a', 'c']);
		expect(ids([a, b, c].sort(makeComparator({ col: 'key', dir: 'asc' }, space)))).toEqual(['b', 'c', 'a']);
	});
	it('sorts parent by the parent title', () => {
		const titles = new Map([['E1', 'Zed'], ['E2', 'Apple']]);
		const x = item({ id: 'x', parentId: 'E1' });
		const y = item({ id: 'y', parentId: 'E2', position: 1 });
		expect(ids([x, y].sort(makeComparator({ col: 'parent', dir: 'asc' }, space, titles)))).toEqual(['y', 'x']);
	});
});

describe('list sort param and columns', () => {
	it('parses and encodes sort', () => {
		expect(parseSort('-updated')).toEqual({ col: 'updated', dir: 'desc' });
		expect(parseSort('nope')).toBeNull();
		expect(encodeSort({ col: 'points', dir: 'asc' })).toBe('points');
	});
	it('cycles asc, desc, none', () => {
		const s1 = nextSort(null, 'due');
		const s2 = nextSort(s1, 'due');
		expect(s1).toEqual({ col: 'due', dir: 'asc' });
		expect(s2).toEqual({ col: 'due', dir: 'desc' });
		expect(nextSort(s2, 'due')).toBeNull();
		expect(nextSort(s2, 'key')).toEqual({ col: 'key', dir: 'asc' });
	});
	it('loads saved columns, keeps required ones, survives junk', () => {
		expect(loadColumns(null)).toEqual(DEFAULT_COLUMNS);
		expect(loadColumns('{bad')).toEqual(DEFAULT_COLUMNS);
		expect(loadColumns('["points","zzz"]')).toEqual(['key', 'title', 'points']);
		expect(toggleColumn(['key', 'title'], 'key')).toEqual(['key', 'title']);
		expect(toggleColumn(['key', 'title'], 'due')).toEqual(['key', 'title', 'due']);
	});
	it('selects a range in either direction', () => {
		expect(rangeIds(['a', 'b', 'c', 'd'], 'c', 'a')).toEqual(['a', 'b', 'c']);
		expect(rangeIds(['a', 'b'], 'zz', 'b')).toEqual(['b']);
	});
});
