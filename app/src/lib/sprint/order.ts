import type { SpaceConfig, Sprint } from '@boardapp/shared';

type Meta = SpaceConfig['sprints'];

/** Open sprints for the backlog: active first, then future ones by their saved order, then start date (inventory 56). */
export function sortOpenSprints(sprints: Sprint[], meta: Meta): Sprint[] {
	const ord = (s: Sprint) => meta[s.id]?.order ?? Number.POSITIVE_INFINITY;
	return sprints
		.filter((s) => s.state !== 'closed')
		.sort((a, b) => {
			if (a.state !== b.state) return a.state === 'active' ? -1 : b.state === 'active' ? 1 : 0;
			return ord(a) - ord(b) || a.startDate.localeCompare(b.startDate);
		});
}

/** Completed sprints that were not deleted from the app, newest first. */
export function completedSprints(sprints: Sprint[], meta: Meta): Sprint[] {
	return sprints
		.filter((s) => s.state === 'closed' && !meta[s.id]?.hidden)
		.sort((a, b) => (b.completedAt ?? b.startDate).localeCompare(a.completedAt ?? a.startDate));
}

/**
 * Move a future sprint one place up or down among the future sprints. Returns the new `order` of every
 * future sprint whose order changes (all of them get an explicit order, 0..n-1), or [] when it cannot move.
 */
export function moveFuture(sorted: Sprint[], id: string, dir: -1 | 1, meta: Meta): { id: string; order: number }[] {
	const future = sorted.filter((s) => s.state === 'future');
	const i = future.findIndex((s) => s.id === id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= future.length) return [];
	const next = [...future];
	[next[i], next[j]] = [next[j]!, next[i]!];
	return next.map((s, order) => ({ id: s.id, order })).filter((x) => meta[x.id]?.order !== x.order);
}

/**
 * Inventory 57: the warning shown when work is added to a sprint that is already running (its scope changes).
 * `null` when the target is not an active sprint or nothing new joins it.
 */
export function scopeChangeWarning(
	sprints: Sprint[],
	items: { id: string; key: string; sprintId: string | null; points: number | null }[],
	ids: string[],
	target: string | null
): string | null {
	const sp = target ? sprints.find((s) => s.id === target && s.state === 'active') : undefined;
	if (!sp) return null;
	const joining = items.filter((i) => ids.includes(i.id) && i.sprintId !== target);
	if (!joining.length) return null;
	const pts = joining.reduce((n, i) => n + (i.points ?? 0), 0);
	const what = joining.length === 1 ? joining[0]!.key : `${joining.length} items`;
	return `Scope change: ${what}${pts ? ` (${pts} pts)` : ''} added to ${sp.title}, which has already started.`;
}
