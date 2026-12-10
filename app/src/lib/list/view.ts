// List view extras (inventory 34, 79): hide done, group by a field, child rows under parents, copy rows as text,
// column reordering. Wave 5: label and date-bucket groups with "+" per group, CSV rows, paging, chart counts.
import type { CustomField, Item, SpaceDetail } from '@boardapp/shared';
import { displayLabels } from '@boardapp/shared';
import { affectsOf, componentsOf, customText, resolutionOf, startField, timeValue, type ColumnId } from './columns';
import { durationText } from '#lib/item/worklog.js';

type Sp = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;

export type GroupBy = 'none' | 'status' | 'assignee' | 'type' | 'priority' | 'sprint' | 'labels' | 'due' | 'created';
export const GROUP_BYS: { id: GroupBy; label: string }[] = [
	{ id: 'none', label: 'No grouping' },
	{ id: 'status', label: 'Status' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'type', label: 'Work type' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'labels', label: 'Label' },
	{ id: 'due', label: 'Due date' },
	{ id: 'created', label: 'Created' }
];

/** Groups whose "+" creates an item with the group's value (date buckets are ranges, so they have none). */
export const CREATE_IN_GROUP = new Set<GroupBy>(['status', 'assignee', 'type', 'priority', 'sprint', 'labels']);

export function isDone(it: Item, space: Pick<SpaceDetail, 'statuses'>): boolean {
	return space.statuses.find((s) => s.id === it.statusId)?.category === 'done';
}

const DAY = 86400_000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Monday (UTC) of the week that holds `t`. */
const weekStart = (t: number) => {
	const d = new Date(ymd(t) + 'T00:00:00Z');
	return d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY;
};

/** Due date buckets in order. Past due dates: "overdue" while open, "past" once done. */
const DUE_ORDER = ['overdue', 'past', 'today', 'this-week', 'next-week', 'later', ''];
const DUE_NAMES: Record<string, string> = {
	overdue: 'Overdue',
	past: 'Was due earlier',
	today: 'Due today',
	'this-week': 'Due this week',
	'next-week': 'Due next week',
	later: 'Due later',
	'': 'No due date'
};
export function dueBucket(it: Pick<Item, 'dueDate' | 'state'>, now: number): string {
	if (!it.dueDate) return '';
	const today = ymd(now);
	if (it.dueDate < today) return it.state === 'OPEN' ? 'overdue' : 'past';
	if (it.dueDate === today) return 'today';
	const t = Date.parse(it.dueDate + 'T00:00:00Z');
	const w = weekStart(now);
	if (t < w + 7 * DAY) return 'this-week';
	if (t < w + 14 * DAY) return 'next-week';
	return 'later';
}

/** Created date buckets, newest first. */
const CREATED_ORDER = ['today', 'yesterday', 'this-week', 'last-week', 'this-month', 'older', ''];
const CREATED_NAMES: Record<string, string> = {
	today: 'Created today',
	yesterday: 'Created yesterday',
	'this-week': 'Created this week',
	'last-week': 'Created last week',
	'this-month': 'Created this month',
	older: 'Created earlier',
	'': 'Created date unknown'
};
export function createdBucket(it: Pick<Item, 'createdAt'>, now: number): string {
	if (!it.createdAt) return '';
	const day = it.createdAt.slice(0, 10);
	if (day === ymd(now)) return 'today';
	if (day === ymd(now - DAY)) return 'yesterday';
	const t = Date.parse(day + 'T00:00:00Z');
	const w = weekStart(now);
	if (t >= w) return 'this-week';
	if (t >= w - 7 * DAY) return 'last-week';
	if (day.slice(0, 7) === ymd(now).slice(0, 7)) return 'this-month';
	return 'older';
}

/** Groups in a stable order (the field's own order; "None" last), each keeping the rows' order. */
export function groupRows(rows: Item[], by: GroupBy, space: Sp, now = Date.now()): { key: string; name: string; items: Item[] }[] {
	if (by === 'none') return [{ key: 'all', name: '', items: rows }];
	const keyOf = (it: Item): [string, string] => {
		if (by === 'status') return [it.statusId ?? '', space.statuses.find((s) => s.id === it.statusId)?.name ?? 'No status'];
		if (by === 'priority') return [it.priorityId ?? '', space.priorities.find((p) => p.id === it.priorityId)?.name ?? 'No priority'];
		if (by === 'sprint') return [it.sprintId ?? '', space.sprints.find((s) => s.id === it.sprintId)?.title ?? 'Backlog'];
		if (by === 'type') return [it.type ?? '', it.type ?? 'No type'];
		if (by === 'labels') {
			// An item with several labels is listed once, under its first label (alphabetical).
			const first = displayLabels(it.labels)
				.map((l) => l.name)
				.sort((a, b) => a.localeCompare(b))[0];
			return [first ?? '', first ?? 'No labels'];
		}
		if (by === 'due') {
			const b = dueBucket(it, now);
			return [b, DUE_NAMES[b]!];
		}
		if (by === 'created') {
			const b = createdBucket(it, now);
			return [b, CREATED_NAMES[b]!];
		}
		const a = it.assignees[0];
		return [a?.login ?? '', a ? (a.name ?? a.login) : 'Unassigned'];
	};
	const order = (k: string): number => {
		if (by === 'due') return DUE_ORDER.indexOf(k);
		if (by === 'created') return CREATED_ORDER.indexOf(k);
		if (k === '') return Number.MAX_SAFE_INTEGER;
		if (by === 'status') return space.statuses.findIndex((s) => s.id === k);
		if (by === 'priority') return space.priorities.findIndex((p) => p.id === k);
		if (by === 'sprint') return space.sprints.findIndex((s) => s.id === k);
		return 0;
	};
	const map = new Map<string, { key: string; name: string; items: Item[] }>();
	for (const it of rows) {
		const [k, name] = keyOf(it);
		if (!map.has(k)) map.set(k, { key: k, name, items: [] });
		map.get(k)!.items.push(it);
	}
	return [...map.values()].sort((a, b) => order(a.key) - order(b.key) || a.name.localeCompare(b.name));
}

export interface GroupCreate {
	fields: { field: 'status' | 'priority' | 'sprint'; value: string }[];
	assignees?: string[];
	labels?: string[];
	type?: string;
}
/**
 * What a "+" on a group header creates with: the group's value as a create field, assignee, label or work type.
 * Null when the grouping has no single value to give (date buckets).
 */
export function groupCreateValues(by: GroupBy, key: string): GroupCreate | null {
	if (!CREATE_IN_GROUP.has(by)) return null;
	if (by === 'status' || by === 'priority' || by === 'sprint') return { fields: key ? [{ field: by, value: key }] : [] };
	if (by === 'assignee') return { fields: [], ...(key ? { assignees: [key] } : {}) };
	if (by === 'labels') return { fields: [], ...(key ? { labels: [key] } : {}) };
	return { fields: [], ...(key ? { type: key } : {}) };
}

/** Children right under their parent (indented by depth) when the parent is in the list; others stay in place. */
export function nestChildren(rows: Item[]): { item: Item; depth: number }[] {
	const ids = new Set(rows.map((r) => r.id));
	const kids = new Map<string, Item[]>();
	for (const r of rows) if (r.parentId && ids.has(r.parentId)) (kids.get(r.parentId) ?? kids.set(r.parentId, []).get(r.parentId)!).push(r);
	const out: { item: Item; depth: number }[] = [];
	const seen = new Set<string>();
	const walk = (it: Item, depth: number) => {
		if (seen.has(it.id)) return;
		seen.add(it.id);
		out.push({ item: it, depth });
		for (const k of kids.get(it.id) ?? []) walk(k, depth + 1);
	};
	for (const r of rows) if (!r.parentId || !ids.has(r.parentId)) walk(r, 0);
	for (const r of rows) walk(r, 0); // a parent loop: show the rest flat
	return out;
}

/** Plain text of one cell, for copying rows, CSV export, chart buckets and format rules. */
export function cellText(it: Item, col: ColumnId, space: Sp, titles: Map<string, string>, fields: CustomField[] = []): string {
	switch (col) {
		case 'key':
			return it.key;
		case 'type':
			return it.type ?? '';
		case 'title':
			return it.title;
		case 'status':
			return space.statuses.find((s) => s.id === it.statusId)?.name ?? '';
		case 'priority':
			return space.priorities.find((p) => p.id === it.priorityId)?.name ?? '';
		case 'assignee':
			return it.assignees.map((a) => a.login).join(', ');
		case 'reporter':
			return it.author?.login ?? '';
		case 'points':
			return it.points == null ? '' : String(it.points);
		case 'sprint':
			return space.sprints.find((s) => s.id === it.sprintId)?.title ?? '';
		case 'labels':
			return it.labels.map((l) => l.name).join(', ');
		case 'components':
			return componentsOf(it).join(', ');
		case 'affects':
			return affectsOf(it).join(', ');
		case 'due':
			return it.dueDate ?? '';
		case 'startDate':
			return customText(it, startField(fields));
		case 'updated':
			return it.updatedAt.slice(0, 10);
		case 'created':
			return it.createdAt?.slice(0, 10) ?? '';
		case 'resolved':
			return it.closedAt?.slice(0, 10) ?? '';
		case 'resolution':
			return resolutionOf(it);
		case 'subtasks':
			return it.subIssues.total ? `${it.subIssues.completed}/${it.subIssues.total}` : '';
		case 'parent':
			return it.parentId ? (titles.get(it.parentId) ?? '') : '';
		case 'fixVersion':
			return it.milestone ?? '';
		case 'estimate':
		case 'spent':
		case 'remaining':
			return durationText(timeValue(it, col, fields));
		default:
			return customText(
				it,
				fields.find((f) => `cf:${f.id}` === col)
			);
	}
}

/** Tab-separated rows with a header line, ready to paste into a spreadsheet or a message. */
export function rowsAsText(rows: Item[], cols: { id: ColumnId; label: string }[], space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = []): string {
	const clean = (v: string) => v.replace(/[\t\r\n]+/g, ' ');
	return [cols.map((c) => c.label).join('\t'), ...rows.map((r) => cols.map((c) => clean(cellText(r, c.id, space, titles, fields))).join('\t'))].join('\n');
}

/** CSV rows (header first) of the shown columns, for every row that matches (not only the rendered page). */
export function rowsAsCsvRows(rows: Item[], cols: { id: ColumnId; label: string }[], space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = []): string[][] {
	return [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => cellText(r, c.id, space, titles, fields)))];
}

/** Rows render in pages of 50: the first `limit` of the shown rows, with "n of m" and Load more. */
export const PAGE_SIZE = 50;
export function pageInfo(total: number, limit: number): { shown: number; total: number; more: number } {
	const shown = Math.min(total, Math.max(0, limit));
	return { shown, total, more: Math.min(PAGE_SIZE, total - shown) };
}

/** Columns the list chart can count by. */
export const CHART_COLUMNS: ColumnId[] = ['status', 'priority', 'type', 'assignee', 'reporter', 'sprint', 'labels', 'components', 'fixVersion', 'resolution'];
const MULTI = new Set<ColumnId>(['assignee', 'labels', 'components']);
/** How many rows have each value of a column. Multi-value columns count each value; empty values come last. */
export function chartCounts(rows: Item[], col: ColumnId, space: Sp, titles: Map<string, string> = new Map(), fields: CustomField[] = []): { label: string; count: number }[] {
	const m = new Map<string, number>();
	for (const r of rows) {
		const t = col === 'labels' ? displayLabels(r.labels).map((l) => l.name).join(', ') : cellText(r, col, space, titles, fields);
		const vals = MULTI.has(col) ? t.split(', ').filter(Boolean) : [t];
		for (const v of vals.length ? vals : ['']) m.set(v, (m.get(v) ?? 0) + 1);
	}
	const none = col === 'assignee' ? 'Unassigned' : col === 'sprint' ? 'Backlog' : 'None';
	// Option fields keep the space's order (status, priority); others go by count. Empty values last.
	const order = (l: string) => (col === 'status' ? space.statuses.findIndex((s) => s.name === l) : col === 'priority' ? space.priorities.findIndex((p) => p.name === l) : 0);
	return [...m.entries()]
		.sort((a, b) => Number(a[0] === '') - Number(b[0] === '') || order(a[0]) - order(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([label, count]) => ({ label: label || none, count }));
}

/** Move a column from one index to another (drag to reorder). */
export function moveColumn<T>(cols: T[], from: number, to: number): T[] {
	if (from === to || from < 0 || to < 0 || from >= cols.length || to >= cols.length) return cols;
	const next = [...cols];
	const [x] = next.splice(from, 1);
	next.splice(to, 0, x!);
	return next;
}

/** Manual rank only makes sense on the plain list: no sort, no grouping, no nesting. */
export function canRank(sort: unknown, groupBy: string, nest: boolean): boolean {
	return !sort && groupBy === 'none' && !nest;
}

/**
 * Where a row lands when it moves from `from` to `to` in the shown rows (drag, or Alt+Arrow).
 * Returns the item it goes after (null: the top) and a position for the optimistic sort,
 * or null when nothing moves.
 */
export function rankMove(rows: Item[], from: number, to: number): { afterItemId: string | null; position: number } | null {
	if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return null;
	const rest = rows.filter((_, i) => i !== from);
	const prev = rest[to - 1];
	const next = rest[to];
	const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1 : next ? next.position - 1 : 0;
	return { afterItemId: prev?.id ?? null, position };
}
