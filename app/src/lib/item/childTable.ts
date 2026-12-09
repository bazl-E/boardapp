import type { Item, ItemRef } from '@boardapp/shared';
import { makeComparator, nextSort, type Sort } from '../list/columns';

/** Child work items table in the item view: columns, saved column choice (per user), sorting. Pure logic, unit tested. */

export type ChildColumn = 'key' | 'title' | 'status' | 'assignee' | 'priority' | 'points' | 'sprint';

export const CHILD_COLUMNS: { id: ChildColumn; label: string; required?: boolean }[] = [
	{ id: 'key', label: 'Key', required: true },
	{ id: 'title', label: 'Summary', required: true },
	{ id: 'status', label: 'Status' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'points', label: 'Story points' },
	{ id: 'sprint', label: 'Sprint' }
];

export const DEFAULT_CHILD_COLUMNS: ChildColumn[] = ['key', 'title', 'status', 'assignee', 'priority'];

const IDS = new Set<string>(CHILD_COLUMNS.map((c) => c.id));

/** localStorage key: the column choice is remembered per signed-in user (shared by every space). */
export const childColumnsKey = (login: string) => `boardapp:child-columns:${login || 'anon'}`;

/** Saved columns, shown in the fixed table order; required ones always on, unknown ids dropped. */
export function loadChildColumns(raw: string | null): ChildColumn[] {
	if (!raw) return DEFAULT_CHILD_COLUMNS;
	try {
		const v = JSON.parse(raw);
		if (!Array.isArray(v)) return DEFAULT_CHILD_COLUMNS;
		const want = new Set(v.filter((x): x is string => typeof x === 'string' && IDS.has(x)));
		return CHILD_COLUMNS.filter((c) => c.required || want.has(c.id)).map((c) => c.id);
	} catch {
		return DEFAULT_CHILD_COLUMNS;
	}
}

export function toggleChildColumn(cols: ChildColumn[], id: ChildColumn): ChildColumn[] {
	if (CHILD_COLUMNS.find((c) => c.id === id)?.required) return cols;
	const on = new Set(cols);
	if (on.has(id)) on.delete(id);
	else on.add(id);
	return CHILD_COLUMNS.filter((c) => on.has(c.id)).map((c) => c.id);
}

/**
 * One row per child: the full item from the space's item list when it is loaded (assignee, priority, points,
 * sprint), else what the reference carries. `position` is the child's place in the parent, so an unsorted table
 * keeps the parent's order.
 */
export function childRows(children: ItemRef[], all: Item[]): (Item & { loaded: boolean })[] {
	const byId = new Map(all.map((x) => [x.id, x]));
	return children.map((r, i) => {
		const full = byId.get(r.id);
		if (full) return { ...full, statusId: r.statusId ?? full.statusId, state: r.state, position: i, loaded: true };
		return {
			id: r.id,
			projectItemId: '',
			repo: '',
			repoName: r.repoName,
			number: r.number,
			key: r.key,
			title: r.title,
			type: r.type ?? null,
			statusId: r.statusId ?? null,
			priorityId: null,
			sprintId: null,
			points: null,
			dueDate: null,
			assignees: [],
			labels: [],
			milestone: null,
			state: r.state,
			position: i,
			loaded: false
		} as unknown as Item & { loaded: boolean };
	});
}

export { nextSort, type Sort };

/** Rows in table order: the chosen sort (empty values last), ties and no sort keep the parent's order. */
export function sortChildren<T extends Item>(rows: T[], sort: Sort | null, space: Parameters<typeof makeComparator>[1]): T[] {
	return [...rows].sort(makeComparator(sort, space));
}

/** Done count for the progress bar: closed items or items in a done-category status. */
export function doneCount(children: Pick<ItemRef, 'state' | 'statusId'>[], doneIds: Set<string>): number {
	return children.filter((c) => c.state === 'CLOSED' || (!!c.statusId && doneIds.has(c.statusId))).length;
}
