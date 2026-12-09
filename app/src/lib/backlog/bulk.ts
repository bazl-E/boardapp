import type { BatchOp, Item, Repo, SpaceDetail } from '@boardapp/shared';
import { byPosition } from '../board';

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
}
const VIEW_KEY = 'boardapp:backlog-view';
export function loadBacklogView(): BacklogView {
	const d: BacklogView = { hidden: [], epicPanel: false, versionPanel: false, insights: false };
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

/** CSV of rows (RFC 4180 quoting). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
	const cell = (v: string | number | null | undefined) => {
		const s = v == null ? '' : String(v);
		return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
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

/** The confirm text: which items move, where, and what they lose. At most `max` items are listed by key. */
export function moveSummary(items: Pick<Item, 'key' | 'title'>[], toName: string, repo: string, max = 8): string {
	const keys = items.slice(0, max).map((i) => i.key);
	const list = items.length > max ? `${keys.join(', ')} and ${items.length - max} more` : keys.length > 1 ? `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}` : (keys[0] ?? '');
	return `${list} ${items.length === 1 ? 'moves' : 'move'} to ${toName} (${repo}). They get new keys there and start in its first column, without sprint, priority or points.`;
}
