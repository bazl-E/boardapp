import type { CustomField, Item, SpaceDetail } from '@boardapp/shared';
import { AFFECTS_PREFIX, timeFieldKey } from '@boardapp/shared';
import { itemTime, timeFieldIds } from '#lib/item/worklog.js';

/** List view (S16) columns, sorting and the saved column choice. Pure logic, unit tested. */

export type BuiltinColumnId =
	| 'key'
	| 'type'
	| 'title'
	| 'status'
	| 'priority'
	| 'assignee'
	| 'points'
	| 'sprint'
	| 'labels'
	| 'due'
	| 'updated'
	| 'parent'
	| 'fixVersion'
	| 'reporter'
	| 'resolution'
	| 'created'
	| 'resolved'
	| 'components'
	| 'affects'
	| 'startDate'
	| 'subtasks'
	| 'estimate'
	| 'spent'
	| 'remaining';
/** Built-in columns, or `cf:<field id>` for a GitHub Project field the space does not manage (custom field). */
export type ColumnId = BuiltinColumnId | `cf:${string}`;

export interface ColumnDef {
	id: ColumnId;
	label: string;
	required?: boolean;
}

export const COLUMNS: ColumnDef[] = [
	{ id: 'key', label: 'Key', required: true },
	{ id: 'type', label: 'Type' },
	{ id: 'title', label: 'Summary', required: true },
	{ id: 'status', label: 'Status' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'reporter', label: 'Reporter' },
	{ id: 'points', label: 'Points' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'labels', label: 'Labels' },
	{ id: 'components', label: 'Components' },
	{ id: 'due', label: 'Due' },
	{ id: 'startDate', label: 'Start date' },
	{ id: 'created', label: 'Created' },
	{ id: 'updated', label: 'Updated' },
	{ id: 'resolved', label: 'Resolved' },
	{ id: 'resolution', label: 'Resolution' },
	{ id: 'parent', label: 'Parent' },
	{ id: 'subtasks', label: 'Sub-task progress' },
	{ id: 'fixVersion', label: 'Fix version' },
	{ id: 'affects', label: 'Affects versions' },
	// Time tracking (row 189): the Project fields Original estimate, Time spent and Remaining, shown as durations.
	{ id: 'estimate', label: 'Original estimate' },
	{ id: 'spent', label: 'Time spent' },
	{ id: 'remaining', label: 'Remaining' }
];

/** The time tracking columns and the time field each reads. */
export const TIME_COLUMNS = { estimate: 'estimate', spent: 'spent', remaining: 'remaining' } as const;
export const isTimeColumn = (c: ColumnId): c is keyof typeof TIME_COLUMNS => c in TIME_COLUMNS;
/** Minutes of a time column for an item, or null. */
export const timeValue = (it: Item, col: keyof typeof TIME_COLUMNS, fields: CustomField[]) => itemTime(it, timeFieldIds(fields))[col];

export const DEFAULT_COLUMNS: ColumnId[] = ['key', 'type', 'title', 'status', 'priority', 'assignee', 'points', 'sprint', 'updated'];

const IDS = new Set<string>(COLUMNS.map((c) => c.id));
const isColumnId = (x: unknown): x is ColumnId => typeof x === 'string' && (IDS.has(x) || /^cf:[\w-]{1,50}$/.test(x));

/**
 * Built-in and custom field columns. The start date column reads the Project date field named "Start date", and the
 * time columns the time tracking fields, so those fields do not show again as custom field columns.
 */
export function allColumns(fields: CustomField[] = []): ColumnDef[] {
	const start = startField(fields);
	return [...COLUMNS, ...fields.filter((f) => f.id !== start?.id && !timeFieldKey(f)).map((f) => ({ id: `cf:${f.id}` as ColumnId, label: f.name }))];
}

export function columnLabel(id: ColumnId, fields: CustomField[] = []): string {
	return allColumns(fields).find((c) => c.id === id)?.label ?? (id.startsWith('cf:') ? 'Removed field' : id);
}

export const startField = (fields: CustomField[]) => fields.find((f) => f.dataType === 'DATE' && f.name.toLowerCase() === 'start date');

export interface Sort {
	col: ColumnId;
	dir: 'asc' | 'desc';
}

/** `sort=priority` or `sort=-updated` (leading minus = descending). Unknown values give null (default order). */
export function parseSort(s: string | null | undefined): Sort | null {
	if (!s) return null;
	const desc = s.startsWith('-');
	const col = desc ? s.slice(1) : s;
	return isColumnId(col) ? { col, dir: desc ? 'desc' : 'asc' } : null;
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
type Sp = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;

const COMP = 'component:';
export const componentsOf = (it: Item) => it.labels.map((l) => l.name).filter((n) => n.toLowerCase().startsWith(COMP)).map((n) => n.slice(COMP.length));
export const affectsOf = (it: Item) => it.labels.map((l) => l.name).filter((n) => n.toLowerCase().startsWith(AFFECTS_PREFIX)).map((n) => n.slice(AFFECTS_PREFIX.length));

/** Resolution as people read it: unresolved while open, else how it was closed. */
export function resolutionOf(it: Pick<Item, 'state' | 'stateReason'>): string {
	if (it.state === 'OPEN') return 'Unresolved';
	return it.stateReason === 'NOT_PLANNED' ? "Won't do" : it.stateReason === 'DUPLICATE' ? 'Duplicate' : 'Done';
}

/** A custom field's value as text (option and iteration ids become their names). */
export function customText(it: Item, f: CustomField | undefined): string {
	if (!f) return '';
	const v = it.custom?.[f.id];
	if (v == null) return '';
	if (f.dataType === 'SINGLE_SELECT') return f.options?.find((o) => o.id === v)?.name ?? '';
	if (f.dataType === 'ITERATION') return f.iterations?.find((o) => o.id === v)?.title ?? '';
	return String(v);
}
const fieldOf = (col: ColumnId, fields: CustomField[]) => (col === 'startDate' ? startField(fields) : col.startsWith('cf:') ? fields.find((f) => `cf:${f.id}` === col) : undefined);

/** The value a column sorts by. Option fields sort by their order in the space (priority: highest first). */
export function sortValue(item: Item, col: ColumnId, space: Sp, titles: Map<string, string>, fields: CustomField[] = []): Val {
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
		case 'reporter':
			return item.author?.login.toLowerCase() ?? null;
		case 'points':
			return item.points;
		case 'sprint': {
			const s = space.sprints.find((x) => x.id === item.sprintId);
			return s ? s.startDate : null;
		}
		case 'labels':
			return item.labels.filter((l) => l.name !== 'flagged' && !l.name.startsWith('component:')).map((l) => l.name.toLowerCase()).sort()[0] ?? null;
		case 'components':
			return componentsOf(item).map((c) => c.toLowerCase()).sort()[0] ?? null;
		case 'affects':
			return affectsOf(item).map((c) => c.toLowerCase()).sort()[0] ?? null;
		case 'due':
			return item.dueDate;
		case 'updated':
			return item.updatedAt;
		case 'created':
			return item.createdAt ?? null;
		case 'resolved':
			return item.closedAt ?? null;
		case 'resolution':
			return item.state === 'OPEN' ? null : resolutionOf(item).toLowerCase();
		case 'subtasks':
			return item.subIssues.total ? item.subIssues.completed / item.subIssues.total : null;
		case 'parent':
			return item.parentId ? (titles.get(item.parentId)?.toLowerCase() ?? null) : null;
		case 'fixVersion':
			return item.milestone?.toLowerCase() ?? null;
		case 'estimate':
		case 'spent':
		case 'remaining':
			return timeValue(item, col, fields);
		default: {
			const f = fieldOf(col, fields);
			const v = f ? item.custom?.[f.id] : undefined;
			if (v == null) return null;
			if (typeof v === 'number') return v;
			if (f!.dataType === 'SINGLE_SELECT') {
				const i = f!.options?.findIndex((o) => o.id === v) ?? -1;
				return i < 0 ? null : i;
			}
			return customText(item, f).toLowerCase() || null;
		}
	}
}

/** Comparator for a sort. Empty values go last in both directions; ties keep rank order (position). */
export function makeComparator(sort: Sort | null, space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = []) {
	return (a: Item, b: Item): number => {
		if (sort) {
			const va = sortValue(a, sort.col, space, titles, fields);
			const vb = sortValue(b, sort.col, space, titles, fields);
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

/** Clean a saved column list: known ids only, no duplicates, required columns first when missing. */
export function cleanColumns(v: unknown): ColumnId[] {
	if (!Array.isArray(v)) return DEFAULT_COLUMNS;
	// Saved order wins (columns can be dragged, inventory 79); required columns missing from it go first.
	const saved = [...new Set(v.filter(isColumnId))];
	const missing = COLUMNS.filter((c) => c.required && !saved.includes(c.id)).map((c) => c.id);
	return [...missing, ...saved];
}

/** Columns saved per space in localStorage (the older format); required ones are always on, unknown ids dropped. */
export function loadColumns(raw: string | null): ColumnId[] {
	if (!raw) return DEFAULT_COLUMNS;
	try {
		return cleanColumns(JSON.parse(raw));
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

/** Column widths: at least 60 px, at most 800 px; resizing by keyboard moves 16 px a step. */
export const MIN_WIDTH = 60;
export const MAX_WIDTH = 800;
export function clampWidth(w: number): number {
	return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));
}

/** Move a column one place left or right in the shown order (header menu). */
export function shiftColumn(cols: ColumnId[], id: ColumnId, dir: -1 | 1): ColumnId[] {
	const i = cols.indexOf(id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= cols.length) return cols;
	const next = [...cols];
	[next[i], next[j]] = [next[j]!, next[i]!];
	return next;
}
