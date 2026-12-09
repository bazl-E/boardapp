import type { Item, SpaceDetail } from '@boardapp/shared';

/** List view (S16) columns, sorting and the saved column choice. Pure logic, unit tested. */

export type ColumnId = 'key' | 'type' | 'title' | 'status' | 'priority' | 'assignee' | 'points' | 'sprint' | 'labels' | 'due' | 'updated' | 'parent' | 'fixVersion';

export const COLUMNS: { id: ColumnId; label: string; required?: boolean }[] = [
	{ id: 'key', label: 'Key', required: true },
	{ id: 'type', label: 'Type' },
	{ id: 'title', label: 'Summary', required: true },
	{ id: 'status', label: 'Status' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'points', label: 'Points' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'labels', label: 'Labels' },
	{ id: 'due', label: 'Due' },
	{ id: 'updated', label: 'Updated' },
	{ id: 'parent', label: 'Parent' },
	{ id: 'fixVersion', label: 'Version' }
];

export const DEFAULT_COLUMNS: ColumnId[] = ['key', 'type', 'title', 'status', 'priority', 'assignee', 'points', 'sprint', 'updated'];

const IDS = new Set<string>(COLUMNS.map((c) => c.id));

export interface Sort {
	col: ColumnId;
	dir: 'asc' | 'desc';
}

/** `sort=priority` or `sort=-updated` (leading minus = descending). Unknown values give null (default order). */
export function parseSort(s: string | null | undefined): Sort | null {
	if (!s) return null;
	const desc = s.startsWith('-');
	const col = desc ? s.slice(1) : s;
	return IDS.has(col) ? { col: col as ColumnId, dir: desc ? 'desc' : 'asc' } : null;
}

export function encodeSort(s: Sort | null): string | null {
	return s ? (s.dir === 'desc' ? '-' : '') + s.col : null;
}

/** Click on a header: ascending, then descending, then back to the default order. */
export function nextSort(cur: Sort | null, col: ColumnId): Sort | null {
	if (!cur || cur.col !== col) return { col, dir: 'asc' };
	if (cur.dir === 'asc') return { col, dir: 'desc' };
	return null;
}

type Val = string | number | null;

/** The value a column sorts by. Option fields sort by their order in the space (priority: highest first). */
export function sortValue(item: Item, col: ColumnId, space: Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>, titles: Map<string, string>): Val {
	switch (col) {
		case 'key':
			return item.number;
		case 'type':
			return item.type?.toLowerCase() ?? null;
		case 'title':
			return item.title.toLowerCase();
		case 'status': {
			const i = space.statuses.findIndex((s) => s.id === item.statusId);
			return i < 0 ? null : i;
		}
		case 'priority': {
			const i = space.priorities.findIndex((p) => p.id === item.priorityId);
			return i < 0 ? null : i;
		}
		case 'assignee':
			return item.assignees[0]?.login.toLowerCase() ?? null;
		case 'points':
			return item.points;
		case 'sprint': {
			const s = space.sprints.find((x) => x.id === item.sprintId);
			return s ? s.startDate : null;
		}
		case 'labels':
			return item.labels.filter((l) => l.name !== 'flagged' && !l.name.startsWith('component:')).map((l) => l.name.toLowerCase()).sort()[0] ?? null;
		case 'due':
			return item.dueDate;
		case 'updated':
			return item.updatedAt;
		case 'parent':
			return item.parentId ? (titles.get(item.parentId)?.toLowerCase() ?? null) : null;
		case 'fixVersion':
			return item.milestone?.toLowerCase() ?? null;
	}
}

/** Comparator for a sort. Empty values go last in both directions; ties keep rank order (position). */
export function makeComparator(sort: Sort | null, space: Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>, titles: Map<string, string> = new Map()) {
	return (a: Item, b: Item): number => {
		if (sort) {
			const va = sortValue(a, sort.col, space, titles);
			const vb = sortValue(b, sort.col, space, titles);
			if (va === null && vb !== null) return 1;
			if (vb === null && va !== null) return -1;
			if (va !== null && vb !== null && va !== vb) {
				const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
				if (c !== 0) return sort.dir === 'asc' ? c : -c;
			}
		}
		return a.position - b.position;
	};
}

/** Columns saved per space in localStorage; required ones are always on, unknown ids dropped. */
export function loadColumns(raw: string | null): ColumnId[] {
	if (!raw) return DEFAULT_COLUMNS;
	try {
		const v = JSON.parse(raw);
		if (!Array.isArray(v)) return DEFAULT_COLUMNS;
		// Saved order wins (columns can be dragged, inventory 79); required columns missing from it go first.
		const saved = [...new Set(v.filter((x): x is ColumnId => typeof x === 'string' && IDS.has(x)))];
		const missing = COLUMNS.filter((c) => c.required && !saved.includes(c.id)).map((c) => c.id);
		return [...missing, ...saved];
	} catch {
		return DEFAULT_COLUMNS;
	}
}

export function toggleColumn(cols: ColumnId[], id: ColumnId): ColumnId[] {
	if (COLUMNS.find((c) => c.id === id)?.required) return cols;
	return cols.includes(id) ? cols.filter((c) => c !== id) : [...cols, id];
}

/** Ids between two rows (inclusive), for shift-click range selection. */
export function rangeIds(order: string[], from: string, to: string): string[] {
	const a = order.indexOf(from);
	const b = order.indexOf(to);
	if (a < 0 || b < 0) return b >= 0 ? [to] : [];
	const [lo, hi] = a < b ? [a, b] : [b, a];
	return order.slice(lo, hi + 1);
}
