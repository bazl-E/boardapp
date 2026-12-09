// List view extras (inventory 34, 79): hide done, group by a field, child rows under parents, copy rows as text,
// column reordering.
import type { Item, SpaceDetail } from '@boardapp/shared';
import type { ColumnId } from './columns';

type Sp = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;

export type GroupBy = 'none' | 'status' | 'assignee' | 'type' | 'priority' | 'sprint';
export const GROUP_BYS: { id: GroupBy; label: string }[] = [
	{ id: 'none', label: 'No grouping' },
	{ id: 'status', label: 'Status' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'type', label: 'Work type' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'sprint', label: 'Sprint' }
];

export function isDone(it: Item, space: Pick<SpaceDetail, 'statuses'>): boolean {
	return space.statuses.find((s) => s.id === it.statusId)?.category === 'done';
}

/** Groups in a stable order (the field's own order; "None" last), each keeping the rows' order. */
export function groupRows(rows: Item[], by: GroupBy, space: Sp): { key: string; name: string; items: Item[] }[] {
	if (by === 'none') return [{ key: 'all', name: '', items: rows }];
	const keyOf = (it: Item): [string, string] => {
		if (by === 'status') return [it.statusId ?? '', space.statuses.find((s) => s.id === it.statusId)?.name ?? 'No status'];
		if (by === 'priority') return [it.priorityId ?? '', space.priorities.find((p) => p.id === it.priorityId)?.name ?? 'No priority'];
		if (by === 'sprint') return [it.sprintId ?? '', space.sprints.find((s) => s.id === it.sprintId)?.title ?? 'Backlog'];
		if (by === 'type') return [it.type ?? '', it.type ?? 'No type'];
		const a = it.assignees[0];
		return [a?.login ?? '', a ? (a.name ?? a.login) : 'Unassigned'];
	};
	const order = (k: string): number => {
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

/** Plain text of one cell, for copying rows. */
export function cellText(it: Item, col: ColumnId, space: Sp, titles: Map<string, string>): string {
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
		case 'points':
			return it.points == null ? '' : String(it.points);
		case 'sprint':
			return space.sprints.find((s) => s.id === it.sprintId)?.title ?? '';
		case 'labels':
			return it.labels.map((l) => l.name).join(', ');
		case 'due':
			return it.dueDate ?? '';
		case 'updated':
			return it.updatedAt.slice(0, 10);
		case 'parent':
			return it.parentId ? (titles.get(it.parentId) ?? '') : '';
		case 'fixVersion':
			return it.milestone ?? '';
	}
}

/** Tab-separated rows with a header line, ready to paste into a spreadsheet or a message. */
export function rowsAsText(rows: Item[], cols: { id: ColumnId; label: string }[], space: Sp, titles: Map<string, string> = new Map()): string {
	const clean = (v: string) => v.replace(/[\t\r\n]+/g, ' ');
	return [cols.map((c) => c.label).join('\t'), ...rows.map((r) => cols.map((c) => clean(cellText(r, c.id, space, titles))).join('\t'))].join('\n');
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
