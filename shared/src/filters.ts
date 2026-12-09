import type { Item } from './domain';

/**
 * Board and backlog quick filters. Values inside one facet are OR'ed (assignee A or B),
 * facets are AND'ed (assignee A and type Bug), as on Jira's board filter bar.
 * Empty or missing facets match everything.
 */
export interface BoardFilter {
	text?: string; // title or key, case-insensitive
	assignees?: string[]; // logins, plus 'me' and 'unassigned'
	types?: string[]; // work type names; 'none' = no type
	labels?: string[]; // label names
	priorities?: string[]; // priority option ids; 'none' = no priority
	parents?: string[]; // parent (epic) issue ids; 'none' = no parent
	statuses?: string[]; // status option ids
	components?: string[]; // component names (label `component:<name>`)
	versions?: string[]; // milestone titles; 'none' = no version
	sprints?: string[]; // iteration ids; 'none' = backlog
	flagged?: boolean; // true = only flagged, false = only not flagged
	due?: DueFilter[];
	recentlyUpdated?: boolean; // updated in the last 24 hours
}
export type DueFilter = 'overdue' | 'thisWeek' | 'none';

export interface FilterContext {
	me?: string; // signed-in login, for 'me'
	now?: Date; // defaults to new Date()
	/** Today as YYYY-MM-DD in the viewer's time zone; defaults to `now` in UTC. */
	today?: string;
}

export const FLAG_LABEL = 'flagged';
export const COMPONENT_PREFIX = 'component:';

const lc = (s: string) => s.toLowerCase();
const nonEmpty = <T>(a: T[] | undefined): a is T[] => !!a && a.length > 0;

export function isFlagged(item: Pick<Item, 'flagged' | 'labels'>): boolean {
	return item.flagged || item.labels.some((l) => lc(l.name) === FLAG_LABEL);
}

export function componentsOf(item: Pick<Item, 'labels'>): string[] {
	return item.labels.filter((l) => lc(l.name).startsWith(COMPONENT_PREFIX)).map((l) => l.name.slice(COMPONENT_PREFIX.length).trim());
}

function addDays(date: string, n: number): string {
	const d = new Date(date + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Monday..Sunday of the week containing `today`. */
export function weekRange(today: string): { start: string; end: string } {
	const dow = new Date(today + 'T00:00:00Z').getUTCDay(); // 0 Sunday
	const start = addDays(today, -((dow + 6) % 7));
	return { start, end: addDays(start, 6) };
}

export function isFilterEmpty(f: BoardFilter): boolean {
	return (
		!f.text?.trim() &&
		!nonEmpty(f.assignees) &&
		!nonEmpty(f.types) &&
		!nonEmpty(f.labels) &&
		!nonEmpty(f.priorities) &&
		!nonEmpty(f.parents) &&
		!nonEmpty(f.statuses) &&
		!nonEmpty(f.components) &&
		!nonEmpty(f.versions) &&
		!nonEmpty(f.sprints) &&
		f.flagged === undefined &&
		!nonEmpty(f.due) &&
		!f.recentlyUpdated
	);
}

/** Build a predicate once, then use it in `items.filter(pred)`. */
export function makeItemFilter(f: BoardFilter, ctx: FilterContext = {}): (item: Item) => boolean {
	const now = ctx.now ?? new Date();
	const today = ctx.today ?? now.toISOString().slice(0, 10);
	const week = weekRange(today);
	const text = f.text?.trim().toLowerCase() ?? '';
	const assignees = nonEmpty(f.assignees) ? new Set(f.assignees.map((a) => (a === 'me' && ctx.me ? lc(ctx.me) : lc(a)))) : null;
	const types = nonEmpty(f.types) ? new Set(f.types.map(lc)) : null;
	const labels = nonEmpty(f.labels) ? new Set(f.labels.map(lc)) : null;
	const priorities = nonEmpty(f.priorities) ? new Set(f.priorities) : null;
	const parents = nonEmpty(f.parents) ? new Set(f.parents) : null;
	const statuses = nonEmpty(f.statuses) ? new Set(f.statuses) : null;
	const components = nonEmpty(f.components) ? new Set(f.components.map(lc)) : null;
	const versions = nonEmpty(f.versions) ? new Set(f.versions.map(lc)) : null;
	const sprints = nonEmpty(f.sprints) ? new Set(f.sprints) : null;
	const due = nonEmpty(f.due) ? new Set(f.due) : null;
	const updatedSince = now.getTime() - 24 * 3600 * 1000;

	return (item) => {
		if (text && !item.title.toLowerCase().includes(text) && !item.key.toLowerCase().includes(text)) return false;
		if (assignees) {
			const ok =
				item.assignees.length === 0
					? assignees.has('unassigned')
					: item.assignees.some((a) => assignees.has(lc(a.login)));
			if (!ok) return false;
		}
		if (types && !types.has(item.type ? lc(item.type) : 'none')) return false;
		if (labels && !item.labels.some((l) => labels.has(lc(l.name)))) return false;
		if (priorities && !priorities.has(item.priorityId ?? 'none')) return false;
		if (parents && !parents.has(item.parentId ?? 'none')) return false;
		if (statuses && !(item.statusId && statuses.has(item.statusId))) return false;
		if (components && !componentsOf(item).some((c) => components.has(lc(c)))) return false;
		if (versions && !versions.has(item.milestone ? lc(item.milestone) : 'none')) return false;
		if (sprints && !sprints.has(item.sprintId ?? 'none')) return false;
		if (f.flagged !== undefined && isFlagged(item) !== f.flagged) return false;
		if (due) {
			const d = item.dueDate;
			const ok =
				(due.has('none') && !d) ||
				(due.has('overdue') && !!d && d < today && item.state === 'OPEN') ||
				(due.has('thisWeek') && !!d && d >= week.start && d <= week.end);
			if (!ok) return false;
		}
		if (f.recentlyUpdated && !(Date.parse(item.updatedAt) >= updatedSince)) return false;
		return true;
	};
}

export function filterItems(items: Item[], f: BoardFilter, ctx: FilterContext = {}): Item[] {
	if (isFilterEmpty(f)) return items;
	return items.filter(makeItemFilter(f, ctx));
}
