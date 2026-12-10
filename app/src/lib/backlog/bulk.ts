import { toCsv as sharedToCsv } from '@boardapp/shared/reports/csv';
import type { BatchOp, Item, Repo, SpaceDetail, StatusOption } from '@boardapp/shared';
import { byPosition } from '../board';
import { mapStatus, mapType, moveOp } from '../item/moveSpace';

/**
 * Rank ops that send the selected items to the top or bottom of the order, keeping their relative order.
 * Positions are space wide, so the top of the order is also the top of each sprint and of the backlog.
 */
export function sendToOps(all: Item[], ids: Set<string>, where: 'top' | 'bottom'): BatchOp[] {
	const ordered = [...all].sort(byPosition);
	const picked = ordered.filter((i) => ids.has(i.id));
	if (!picked.length) return [];
	const rest = ordered.filter((i) => !ids.has(i.id));
	let after: string | null = where === 'top' ? null : (rest.at(-1)?.id ?? null);
	return picked.map((it) => {
		const op: BatchOp = { op: 'rank', itemId: it.id, afterItemId: after };
		after = it.id;
		return op;
	});
}

/** Fields a backlog row edits in place. */
export type EditField = 'title' | 'assignee' | 'priority' | 'parent' | 'points';

export type BulkMode = 'add' | 'remove' | 'replace' | 'clear';
export type BulkField = 'labels' | 'assignees';

export interface BulkChange {
	item: Item;
	before: string[];
	after: string[];
	add: string[];
	remove: string[];
}

const current = (it: Item, field: BulkField) => (field === 'labels' ? it.labels.map((l) => l.name) : it.assignees.map((a) => a.login));

/**
 * The review step of a bulk edit: what each item has now and will have after.
 * add: add the values; remove: find and remove them; replace: set exactly the values; clear: remove all.
 * Items that would not change are left out. Field labels (component:, type:, flagged) are never removed by
 * "replace" or "clear" (they hold other fields).
 */
export function planBulkEdit(items: Item[], field: BulkField, mode: BulkMode, values: string[], isFieldLabel: (n: string) => boolean = () => false): BulkChange[] {
	const want = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
	const out: BulkChange[] = [];
	for (const item of items) {
		const before = current(item, field);
		const keep = (v: string) => field === 'labels' && isFieldLabel(v);
		let after: string[];
		if (mode === 'add') after = [...before, ...want.filter((v) => !before.includes(v))];
		else if (mode === 'remove') after = before.filter((v) => !want.includes(v));
		else if (mode === 'replace') after = [...before.filter(keep), ...want.filter((v) => !keep(v))];
		else after = before.filter(keep);
		const add = after.filter((v) => !before.includes(v));
		const remove = before.filter((v) => !after.includes(v));
		if (add.length || remove.length) out.push({ item, before, after, add, remove });
	}
	return out;
}

/** Batch ops for a plan (at most 10 names per list per op, so big changes split). */
export function planOps(plan: BulkChange[], field: BulkField): BatchOp[] {
	const ops: BatchOp[] = [];
	for (const c of plan) {
		for (let i = 0; i < Math.max(c.add.length, c.remove.length); i += 10) {
			ops.push({ op: field, itemId: c.item.id, add: c.add.slice(i, i + 10), remove: c.remove.slice(i, i + 10) });
		}
	}
	return ops;
}

/** Row fields a person can hide in the backlog's view settings. */
export const ROW_FIELDS = ['type', 'epic', 'labels', 'status', 'estimate', 'priority', 'assignee'] as const;
export type RowField = (typeof ROW_FIELDS)[number];
export interface BacklogView {
	hidden: RowField[];
	epicPanel: boolean;
	versionPanel: boolean;
	insights: boolean;
	/** Show sprints that hold no work (future sprints only; the active sprint always shows). */
	emptySprints: boolean;
	density: 'comfortable' | 'compact';
}
const VIEW_KEY = 'boardapp:backlog-view';
export function loadBacklogView(): BacklogView {
	const d: BacklogView = { hidden: [], epicPanel: false, versionPanel: false, insights: false, emptySprints: true, density: 'comfortable' };
	try {
		return { ...d, ...(JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<BacklogView>) };
	} catch {
		return d;
	}
}
export function saveBacklogView(v: BacklogView): void {
	try {
		localStorage.setItem(VIEW_KEY, JSON.stringify(v));
	} catch {
		/* storage unavailable */
	}
}

/** Sprint workload: points (or item counts) per first assignee, unassigned last. */
export function workload(items: Item[], count: boolean): { user: Item['assignees'][number] | null; value: number; items: number }[] {
	const m = new Map<string, { user: Item['assignees'][number] | null; value: number; items: number }>();
	for (const it of items) {
		const u = it.assignees[0] ?? null;
		const k = u?.login ?? '';
		const e = m.get(k) ?? { user: u, value: 0, items: 0 };
		e.value += count ? 1 : (it.points ?? 0);
		e.items++;
		m.set(k, e);
	}
	return [...m.values()].sort((a, b) => (a.user ? (b.user ? b.value - a.value : -1) : 1));
}

/** Sprints the backlog shows: all, or (empty sprints hidden) those with work, the active ones and `keep`. */
export function visibleSprints<S extends { id: string; state: string }>(sprints: S[], count: (id: string) => number, showEmpty: boolean, keep?: string | null): S[] {
	return showEmpty ? sprints : sprints.filter((s) => s.state === 'active' || s.id === keep || count(s.id) > 0);
}

/**
 * Where "Move up" / "Move down" one place sends a row inside its sprint or the backlog: the item it goes after
 * (null: the top). Null when it cannot move that way.
 */
export function stepRank(list: { id: string }[], id: string, dir: -1 | 1): { afterItemId: string | null } | null {
	const i = list.findIndex((x) => x.id === id);
	if (i < 0) return null;
	if (dir === -1) return i === 0 ? null : { afterItemId: list[i - 2]?.id ?? null };
	return i === list.length - 1 ? null : { afterItemId: list[i + 1]!.id };
}

/** Commitment (what the sprint held when it started) against what it holds now. */
export function commitmentDelta(committed: { points: number; count: number } | null | undefined, now: { points: number; count: number }, byCount: boolean): { start: number; now: number; delta: number } | null {
	if (!committed) return null;
	const start = byCount ? committed.count : committed.points;
	const cur = byCount ? now.count : now.points;
	return { start, now: cur, delta: cur - start };
}

/** Items of a sprint per work type, most first (no type last). */
export function typeBreakdown(items: Pick<Item, 'type'>[]): { type: string | null; count: number }[] {
	const m = new Map<string | null, number>();
	for (const it of items) m.set(it.type ?? null, (m.get(it.type ?? null) ?? 0) + 1);
	return [...m.entries()]
		.map(([type, count]) => ({ type, count }))
		.sort((a, b) => (a.type === null ? 1 : b.type === null ? -1 : b.count - a.count || a.type.localeCompare(b.type)));
}

/** Epic order after dragging one epic onto another's place: the epic it goes after (null: first). */
export function epicDrop(order: string[], dragged: string, target: string): { order: string[]; afterItemId: string | null } | null {
	const from = order.indexOf(dragged);
	const to = order.indexOf(target);
	if (from < 0 || to < 0 || from === to) return null;
	const next = order.filter((x) => x !== dragged);
	next.splice(to, 0, dragged);
	const at = next.indexOf(dragged);
	return { order: next, afterItemId: at === 0 ? null : next[at - 1]! };
}

/**
 * CSV of rows (RFC 4180 quoting). Text starting with = + - @ (or a tab or carriage return) gets a leading quote so a
 * spreadsheet opening the export never runs an item title like `=HYPERLINK(...)` as a formula: the shared reports cell.
 */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
	return sharedToCsv(rows);
}

/* ---------- move to another space (transfer through /batch) ---------- */

const WRITE = new Set(['WRITE', 'MAINTAIN', 'ADMIN']);

/** Repos of a space that items can move into: the space must be writable and so must the repo. */
export function writableRepos(space: Pick<SpaceDetail, 'viewerPermission' | 'repos'> | undefined): Repo[] {
	if (!space || space.viewerPermission === 'read') return [];
	return space.repos.filter((r) => WRITE.has(String(r.viewerPermission ?? '')));
}

/** One transfer op per selected item. */
export function moveOps(ids: string[], toSid: string, repoId: string): BatchOp[] {
	return ids.map((itemId) => ({ op: 'transfer', itemId, toSid, repoId }));
}

/**
 * Status and work type mapping for a bulk move (the single-item move's rules, item/moveSpace.ts), one entry per
 * distinct status and type among the items. Keys: the source status id or type name ('' for none); values: the
 * target status id or type name.
 */
export interface MoveMapping {
	status: Record<string, string>;
	type: Record<string, string>;
}
export function bulkMoveMapping(
	items: Pick<Item, 'statusId' | 'type'>[],
	from: { statuses: Pick<StatusOption, 'id' | 'name' | 'category'>[]; levelOf: (t: string) => number | undefined },
	to: { statuses: Pick<StatusOption, 'id' | 'name' | 'category'>[]; first: string | null; types: { name: string; level?: number }[] }
): MoveMapping {
	const out: MoveMapping = { status: {}, type: {} };
	for (const it of items) {
		const sk = it.statusId ?? '';
		if (!(sk in out.status)) out.status[sk] = mapStatus(from.statuses.find((s) => s.id === it.statusId), to.statuses, to.first) ?? '';
		const tk = it.type ?? '';
		if (tk && to.types.length && !(tk in out.type)) out.type[tk] = mapType(it.type, to.types, from.levelOf) ?? '';
	}
	return out;
}

/** Transfer ops with each item's mapped status and type (items not loaded get plain transfers). */
export function mappedMoveOps(ids: string[], items: Pick<Item, 'id' | 'statusId' | 'type'>[], toSid: string, repoId: string, map: MoveMapping): BatchOp[] {
	return ids.map((itemId) => {
		const it = items.find((i) => i.id === itemId);
		if (!it) return { op: 'transfer', itemId, toSid, repoId };
		return moveOp(itemId, toSid, repoId, map.status[it.statusId ?? ''] || null, (it.type && map.type[it.type]) || null, it.type);
	});
}

/** The confirm text: which items move, where, and what they lose. At most `max` items are listed by key. */
export function moveSummary(items: Pick<Item, 'key' | 'title'>[], toName: string, repo: string, max = 8, mapped = false): string {
	const keys = items.slice(0, max).map((i) => i.key);
	const list = items.length > max ? `${keys.join(', ')} and ${items.length - max} more` : keys.length > 1 ? `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}` : (keys[0] ?? '');
	const start = mapped ? 'start in the statuses you chose' : 'start in its first column';
	return `${list} ${items.length === 1 ? 'moves' : 'move'} to ${toName} (${repo}). They get new keys there and ${start}, without sprint, priority or points.`;
}
