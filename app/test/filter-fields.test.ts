import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { conditionsToFilter, facetsToQuery, filterToConditions, moveField, orderedFields } from '../src/lib/filters/fields';
import { decodeFilter, encodeFilter } from '../src/lib/filterUrl';
import { groupLanes } from '../src/lib/board/swimlanes';

const space = {
	statuses: [
		{ id: 'st_todo', name: 'To Do', category: 'todo' },
		{ id: 'st_prog', name: 'In Progress', category: 'inprogress' }
	],
	priorities: [{ id: 'pr_high', name: 'High' }],
	sprints: [{ id: 'it_1', title: 'APP Sprint 1' }]
} as never;

const it2 = (p: Partial<Item>): Item => ({ id: 'x', key: 'APP-1', type: 'Task', parentId: null, position: 0, ...p }) as Item;

describe('Filter popover fields', () => {
	it('pinned fields come first, drag reorders', () => {
		expect(orderedFields({ fields: ['parent', 'assignee', 'status'], pinned: ['status'] })).toEqual(['status', 'parent', 'assignee']);
		expect(moveField(['parent', 'assignee', 'status'], 'status', 'parent')).toEqual(['status', 'parent', 'assignee']);
		expect(moveField(['parent', 'assignee', 'status'], 'parent', 'status')).toEqual(['assignee', 'status', 'parent']);
	});

	it('Basic facets become query text; what the language cannot say stays a facet', () => {
		const { query, rest } = facetsToQuery({ types: ['Bug'], statuses: ['st_prog'], assignees: ['me', 'unassigned'], watching: true }, space, []);
		expect(query).toBe('type = "Bug" AND status = "In Progress" AND (assignee = currentUser() OR assignee is EMPTY)');
		expect(rest).toEqual({ watching: true });
	});

	it('Advanced AND rows map to facets, "is not" to the other options', () => {
		const opts = (f: string) => (f === 'status' ? ['st_todo', 'st_prog'] : ['Bug', 'Story']);
		const f = conditionsToFilter(
			[
				{ field: 'type', op: 'is', value: 'Bug' },
				{ field: 'status', op: 'isNot', value: 'st_todo' }
			],
			'and',
			opts,
			(_, v) => v
		);
		expect(f).toEqual({ types: ['Bug'], statuses: ['st_prog'] });
		expect(filterToConditions(f)).toEqual([
			{ field: 'type', op: 'is', value: 'Bug' },
			{ field: 'status', op: 'is', value: 'st_prog' }
		]);
	});

	it('Advanced OR across fields becomes a query', () => {
		const f = conditionsToFilter(
			[
				{ field: 'type', op: 'is', value: 'Bug' },
				{ field: 'assignee', op: 'is', value: 'me' }
			],
			'or',
			() => [],
			(_, v) => v
		);
		expect(f).toEqual({ query: 'type = "Bug" OR assignee = currentUser()' });
		// and it survives the URL
		expect(decodeFilter(encodeFilter(f)).query).toBe(f.query);
	});

	it('story lanes hold sub-tasks under their parent story', () => {
		const story = it2({ id: 's1', key: 'APP-2', type: 'Story', title: 'Checkout' });
		const sub = it2({ id: 't1', key: 'APP-3', type: 'Subtask', parentId: 's1' });
		const loose = it2({ id: 't2', key: 'APP-4' });
		const lanes = groupLanes([sub, loose], 'story', { allItems: [story, sub, loose] });
		expect(lanes.map((l) => [l.name, l.items.map((i) => i.key)])).toEqual([
			['Checkout', ['APP-3']],
			['Other work', ['APP-4']]
		]);
	});
});
