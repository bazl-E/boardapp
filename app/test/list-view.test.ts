import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { DEFAULT_COLUMNS, loadColumns, toggleColumn } from '../src/lib/list/columns';
import { groupRows, isDone, moveColumn, nestChildren, rowsAsText } from '../src/lib/list/view';

let n = 0;
function item(p: Partial<Item>): Item {
	n++;
	return {
		id: `I_${n}`, projectItemId: `PVTI_${n}`, repo: 'R', repoName: 'acme/web', number: n, key: `APP-${n}`, title: `Item ${n}`, type: 'Task',
		statusId: 'st_todo', priorityId: null, sprintId: null, points: null, dueDate: null, assignees: [], labels: [], milestone: null, parentId: null,
		subIssues: { total: 0, completed: 0 }, flagged: false, state: 'OPEN', stateReason: null, position: n, updatedAt: '2026-12-09T00:00:00Z', ...p
	};
}
const space = {
	statuses: [
		{ id: 'st_todo', name: 'To Do', category: 'todo' as const, color: 'GRAY' },
		{ id: 'st_done', name: 'Done', category: 'done' as const, color: 'GREEN' }
	],
	priorities: [{ id: 'p_hi', name: 'High' }, { id: 'p_lo', name: 'Low' }],
	sprints: []
} as never;

describe('list view (34, 79)', () => {
	it('knows done items', () => {
		expect(isDone(item({ statusId: 'st_done' }), space)).toBe(true);
		expect(isDone(item({}), space)).toBe(false);
	});
	it('groups by status in field order, empty group last', () => {
		const a = item({ statusId: 'st_done' });
		const b = item({});
		const c = item({ statusId: null });
		const g = groupRows([a, b, c], 'status', space);
		expect(g.map((x) => x.name)).toEqual(['To Do', 'Done', 'No status']);
		expect(groupRows([a, b], 'none', space)[0]!.items).toEqual([a, b]);
		expect(groupRows([item({ priorityId: 'p_lo' }), item({ priorityId: 'p_hi' })], 'priority', space).map((x) => x.name)).toEqual(['High', 'Low']);
	});
	it('puts children under their parent when the parent is listed', () => {
		const kid = item({});
		const parent = item({});
		kid.parentId = parent.id;
		const orphan = item({ parentId: 'missing' });
		expect(nestChildren([kid, orphan, parent]).map((r) => [r.item.key, r.depth])).toEqual([
			[orphan.key, 0],
			[parent.key, 0],
			[kid.key, 1]
		]);
	});
	it('copies rows as tab-separated text', () => {
		const it1 = item({ title: 'Fix\tthe bug', points: 3 });
		expect(rowsAsText([it1], [{ id: 'key', label: 'Key' }, { id: 'title', label: 'Summary' }, { id: 'status', label: 'Status' }, { id: 'points', label: 'Points' }], space)).toBe(
			`Key\tSummary\tStatus\tPoints\n${it1.key}\tFix the bug\tTo Do\t3`
		);
	});
	it('moves columns and keeps the saved order', () => {
		expect(moveColumn(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
		expect(moveColumn(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
		expect(loadColumns('["status","key","title"]')).toEqual(['status', 'key', 'title']);
		expect(loadColumns(null)).toEqual(DEFAULT_COLUMNS);
		expect(toggleColumn(['status', 'key', 'title'], 'status')).toEqual(['key', 'title']);
	});
});
