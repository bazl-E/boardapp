import { componentsOf, type Item, type StatusOption, type Version } from '@boardapp/shared';

export interface VersionProgress {
	total: number;
	done: number;
	inprogress: number;
	todo: number;
}

/**
 * Items in a version by status category. Closed items count as done whatever their status;
 * items with no status (or a status the space no longer has) count as to do.
 */
export function versionProgress(items: Item[], title: string, statuses: StatusOption[]): VersionProgress {
	const cat = new Map(statuses.map((s) => [s.id, s.category]));
	const p: VersionProgress = { total: 0, done: 0, inprogress: 0, todo: 0 };
	for (const it of items) {
		if (it.milestone !== title) continue;
		p.total++;
		const c = it.state === 'CLOSED' ? 'done' : (it.statusId ? cat.get(it.statusId) : undefined) ?? 'todo';
		p[c]++;
	}
	return p;
}

/** Percent widths for the progress bar (they add up to 100 when there are items). */
export function progressWidths(p: VersionProgress): { done: number; inprogress: number; todo: number } {
	if (!p.total) return { done: 0, inprogress: 0, todo: 0 };
	const done = Math.round((p.done / p.total) * 100);
	const inprogress = Math.round((p.inprogress / p.total) * 100);
	return { done, inprogress, todo: Math.max(0, 100 - done - inprogress) };
}

/** An unreleased version whose due date has passed. `today` is YYYY-MM-DD. */
export function isOverdue(v: Pick<Version, 'state' | 'dueOn'>, today: string): boolean {
	return v.state === 'open' && !!v.dueOn && v.dueOn < today;
}

/** Unreleased first (by due date, undated last), then released (latest due date first). */
export function sortVersions(list: Version[]): Version[] {
	const open = list.filter((v) => v.state === 'open').sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') || a.title.localeCompare(b.title));
	const closed = list.filter((v) => v.state === 'closed').sort((a, b) => (b.dueOn ?? '').localeCompare(a.dueOn ?? '') || a.title.localeCompare(b.title));
	return [...open, ...closed];
}

/** Items per component name (case-insensitive), from `component:` labels. */
export function componentCounts(items: Item[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const it of items) for (const c of componentsOf(it)) m.set(c.toLowerCase(), (m.get(c.toLowerCase()) ?? 0) + 1);
	return m;
}

/** Today in the viewer's time zone as YYYY-MM-DD. */
export function localToday(d = new Date()): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
