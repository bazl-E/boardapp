// Row 27: the board's Insights panel, computed from the cards on the board.
import type { Item, StatusOption, User } from '@boardapp/shared';

export interface Progress {
	todo: number;
	inprogress: number;
	done: number;
	total: number;
	/** Counted in story points (true) or items (false). */
	points: boolean;
}

/** Work by status category; story points when any item has points and `usePoints`, else item counts. */
export function progressOf(items: Item[], statuses: Pick<StatusOption, 'id' | 'category'>[], usePoints: boolean): Progress {
	const cat = new Map(statuses.map((s) => [s.id, s.category]));
	const points = usePoints && items.some((i) => i.points != null);
	const out: Progress = { todo: 0, inprogress: 0, done: 0, total: 0, points };
	for (const it of items) {
		const c = cat.get(it.statusId ?? '') ?? 'todo';
		const v = points ? (it.points ?? 0) : 1;
		out[c] += v;
		out.total += v;
	}
	return out;
}

export interface Load {
	user: User | null;
	open: number;
	points: number;
}

/** Open (not done) work per first assignee, most loaded first, Unassigned last. */
export function workloadOf(items: Item[], statuses: Pick<StatusOption, 'id' | 'category'>[]): Load[] {
	const done = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id));
	const by = new Map<string, Load>();
	for (const it of items) {
		if (it.statusId && done.has(it.statusId)) continue;
		const u = it.assignees[0] ?? null;
		const k = u?.login ?? '';
		const l = by.get(k) ?? { user: u, open: 0, points: 0 };
		l.open++;
		l.points += it.points ?? 0;
		by.set(k, l);
	}
	return [...by.values()].sort((a, b) => (a.user ? 0 : 1) - (b.user ? 0 : 1) || b.open - a.open || (a.user?.login ?? '').localeCompare(b.user?.login ?? ''));
}

/** Open items that have sat longest in their column (needs days from the status history), longest first. */
export function stuckOf(items: Item[], statuses: Pick<StatusOption, 'id' | 'category'>[], daysOf: (it: Item) => number | null, limit = 5): { item: Item; days: number }[] {
	const done = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id));
	return items
		.filter((i) => !(i.statusId && done.has(i.statusId)))
		.map((item) => ({ item, days: daysOf(item) }))
		.filter((x): x is { item: Item; days: number } => x.days != null && x.days >= 1)
		.sort((a, b) => b.days - a.days)
		.slice(0, limit);
}
