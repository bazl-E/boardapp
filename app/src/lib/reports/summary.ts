// Summary tab aggregates: tiles for the last 7 days, items per status category, per priority and per work type,
// epic progress, and the recent activity feed from the report history. Pure, unit tested.
import type { Item, Priority, StatusCategory, StatusOption } from '@boardapp/shared';
import type { ItemHistory } from '@boardapp/shared/reports/history';

export const DAY = 86_400_000;
const WEEK = 7 * DAY;

export interface Tiles {
	completed: number;
	updated: number;
	created: number;
	dueSoon: number;
}

/** Done, updated and created in the last 7 days, and open items due in the next 7 days (overdue ones count too). */
export function summaryTiles(items: Item[], statuses: StatusOption[], now: number): Tiles {
	const cat = categoryOf(statuses);
	const since = now - WEEK;
	const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
	const soon = new Date(now + WEEK).toISOString().slice(0, 10);
	let completed = 0;
	let updated = 0;
	let created = 0;
	let dueSoon = 0;
	for (const it of items) {
		const done = it.state === 'CLOSED' || cat(it.statusId) === 'done';
		if (done && t(it.closedAt) >= since) completed++;
		if (t(it.updatedAt) >= since) updated++;
		if (t(it.createdAt) >= since) created++;
		if (!done && it.dueDate && it.dueDate <= soon) dueSoon++;
	}
	return { completed, updated, created, dueSoon };
}

const categoryOf = (statuses: StatusOption[]) => {
	const m = new Map(statuses.map((s) => [s.id, s.category]));
	return (id: string | null): StatusCategory | null => (id ? (m.get(id) ?? null) : null);
};

export interface Slice {
	key: string;
	name: string;
	count: number;
}

export const CATEGORY_NAMES: Record<StatusCategory | 'none', string> = { todo: 'To do', inprogress: 'In progress', done: 'Done', none: 'No status' };

/** Items per status category (to do, in progress, done, then no status when any). */
export function categorySlices(items: Item[], statuses: StatusOption[]): Slice[] {
	const cat = categoryOf(statuses);
	const n: Record<string, number> = { todo: 0, inprogress: 0, done: 0, none: 0 };
	for (const it of items) n[cat(it.statusId) ?? (it.state === 'CLOSED' ? 'done' : 'none')]!++;
	return (['todo', 'inprogress', 'done', 'none'] as const).filter((k) => k !== 'none' || n.none).map((k) => ({ key: k, name: CATEGORY_NAMES[k], count: n[k]! }));
}

/** Donut arcs: start and end angles (radians, clockwise from the top) for each slice with items. */
export function donutArcs(slices: Slice[]): (Slice & { a0: number; a1: number; share: number })[] {
	const total = slices.reduce((a, s) => a + s.count, 0);
	if (!total) return [];
	let a = 0;
	return slices
		.filter((s) => s.count)
		.map((s) => {
			const share = s.count / total;
			const a0 = a;
			a += share * Math.PI * 2;
			return { ...s, a0, a1: a, share };
		});
}

/** SVG path of a donut segment between two angles (clockwise from the top), outer radius r, inner radius r0. */
export function arcPath(cx: number, cy: number, r: number, r0: number, a0: number, a1: number): string {
	// A full circle cannot be one arc: draw it as two halves.
	if (a1 - a0 >= Math.PI * 2 - 1e-9) return `${arcPath(cx, cy, r, r0, 0, Math.PI)} ${arcPath(cx, cy, r, r0, Math.PI, Math.PI * 2)}`;
	const p = (rad: number, a: number) => `${(cx + rad * Math.sin(a)).toFixed(2)},${(cy - rad * Math.cos(a)).toFixed(2)}`;
	const large = a1 - a0 > Math.PI ? 1 : 0;
	return `M${p(r, a0)} A${r},${r} 0 ${large} 1 ${p(r, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

/** Items per priority in the space's order, then "No priority". */
export function prioritySlices(items: Item[], priorities: Priority[]): Slice[] {
	const out = priorities.map((p) => ({ key: p.id, name: p.name, count: 0 }));
	const none = { key: 'none', name: 'No priority', count: 0 };
	const byId = new Map(out.map((s) => [s.key, s]));
	for (const it of items) ((it.priorityId && byId.get(it.priorityId)) || none).count++;
	return none.count ? [...out, none] : out;
}

/** Items per work type, most first, then by name; "No type" last. */
export function typeSlices(items: Item[]): Slice[] {
	const m = new Map<string, Slice>();
	for (const it of items) {
		const k = it.type ?? '';
		const s = m.get(k) ?? { key: k || 'none', name: it.type ?? 'No type', count: 0 };
		s.count++;
		m.set(k, s);
	}
	return [...m.values()].sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : b.count - a.count || a.name.localeCompare(b.name)));
}

export interface EpicRow {
	id: string;
	key: string;
	number: number;
	title: string;
	done: number;
	total: number;
}

/**
 * Done of total children for each epic (epic-level work types): from the loaded children when there are any, else
 * GitHub's sub-issue summary. Epics with children first, the least done first.
 */
export function epicProgress(items: Item[], statuses: StatusOption[], isEpic: (type: string | null) => boolean): EpicRow[] {
	const cat = categoryOf(statuses);
	const kids = new Map<string, Item[]>();
	for (const it of items) if (it.parentId) kids.set(it.parentId, [...(kids.get(it.parentId) ?? []), it]);
	return items
		.filter((it) => isEpic(it.type))
		.map((e) => {
			const ks = kids.get(e.id);
			const total = ks ? ks.length : e.subIssues.total;
			const done = ks ? ks.filter((k) => k.state === 'CLOSED' || cat(k.statusId) === 'done').length : e.subIssues.completed;
			return { id: e.id, key: e.key, number: e.number, title: e.title, done, total };
		})
		.sort((a, b) => (b.total ? 1 : 0) - (a.total ? 1 : 0) || a.done / (a.total || 1) - b.done / (b.total || 1) || a.key.localeCompare(b.key));
}

export type Activity =
	| { at: string; itemId: string; kind: 'created' }
	| { at: string; itemId: string; kind: 'status'; from: string | null; to: string | null }
	| { at: string; itemId: string; kind: 'closed' | 'reopened' }
	| { at: string; itemId: string; kind: 'assigned' | 'unassigned'; login: string };

/** The newest events of the space (created, status changes, closed, reopened, assigned), newest first. */
export function recentActivity(history: ItemHistory[], limit = 20, since = 0): Activity[] {
	const out: Activity[] = [];
	for (const h of history) {
		out.push({ at: h.createdAt, itemId: h.id, kind: 'created' });
		for (const e of h.events) {
			if (e.t === 'status') out.push({ at: e.at, itemId: h.id, kind: 'status', from: e.from, to: e.to });
			else if (e.t === 'closed' || e.t === 'reopened') out.push({ at: e.at, itemId: h.id, kind: e.t });
			else out.push({ at: e.at, itemId: h.id, kind: e.t, login: e.login });
		}
	}
	return out
		.filter((a) => Date.parse(a.at) >= since)
		.sort((a, b) => b.at.localeCompare(a.at))
		.slice(0, limit);
}

/** What happened, in words, without the item ("moved from To Do to Done"). */
export function activityText(a: Activity): string {
	switch (a.kind) {
		case 'created':
			return 'was created';
		case 'status':
			return a.from ? `moved from ${a.from} to ${a.to ?? 'no status'}` : `moved to ${a.to ?? 'no status'}`;
		case 'closed':
			return 'was closed';
		case 'reopened':
			return 'was reopened';
		case 'assigned':
			return `was assigned to ${a.login}`;
		case 'unassigned':
			return `was unassigned from ${a.login}`;
	}
}

/** Share as a whole percent ("33%"), 0% when there is nothing. */
export const percent = (n: number, total: number): string => `${total ? Math.round((n / total) * 100) : 0}%`;
