import { componentsOf, filterItems, isFieldLabel, isFlagged, type Item, type SpaceDetail } from '@boardapp/shared';
import { compileMiniQuery } from '#lib/board.js';
import type { UrlFilter } from '#lib/filterUrl.js';

/** Quick filters plus the board's custom filter buttons (all AND'ed). */
export function applyFilter(items: Item[], f: UrlFilter, space: SpaceDetail, me?: string): Item[] {
	let out = filterItems(items, f, { me });
	if (f.query?.trim()) out = out.filter(compileMiniQuery(f.query, space, me, items));
	const board = space.config.boards[0];
	for (const id of f.custom ?? []) {
		const cf = board?.customFilters.find((c) => c.id === id);
		if (cf) out = out.filter(compileMiniQuery(cf.query, space, me, items));
	}
	return out;
}

/**
 * Filter menu options. `items` is the view's scope (the board and backlog leave epics out of it), so the
 * epic list comes from `allItems`, every item in the space.
 */
export function facets(items: Item[], allItems: Item[] = items) {
	const labels = new Map<string, string>();
	const comps = new Set<string>();
	const versions = new Set<string>();
	const people = new Map<string, Item['assignees'][number]>();
	const reporters = new Map<string, Item['assignees'][number]>();
	for (const it of items) {
		for (const l of it.labels) if (!isFieldLabel(l.name)) labels.set(l.name, l.color);
		if (it.author) reporters.set(it.author.login, it.author);
		for (const c of componentsOf(it)) comps.add(c);
		if (it.milestone) versions.add(it.milestone);
		for (const a of it.assignees) people.set(a.login, a);
	}
	return {
		labels: [...labels].map(([name, color]) => ({ name, color })).sort((a, b) => a.name.localeCompare(b.name)),
		components: [...comps].sort(),
		versions: [...versions].sort(),
		people: [...people.values()].sort((a, b) => a.login.localeCompare(b.login)),
		reporters: [...reporters.values()].sort((a, b) => a.login.localeCompare(b.login)),
		epics: allItems.filter((i) => i.type === 'Epic')
	};
}

export type CountFacet = 'types' | 'priorities' | 'statuses' | 'assignees' | 'labels' | 'parents' | 'components' | 'versions' | 'sprints' | 'reporters' | 'flagged';
export type ValueCounts = Record<CountFacet, Map<string, number>>;
const COUNT_FACETS: CountFacet[] = ['types', 'priorities', 'statuses', 'assignees', 'labels', 'parents', 'components', 'versions', 'sprints', 'reporters', 'flagged'];

/**
 * How many items in `items` each Basic tab value matches on its own (the number next to the value).
 * Keys follow the URL filter values: option ids, logins plus `me` and `unassigned`, `none` for empty,
 * names and logins in lower case (as the filter compares them), and `true` / `false` for flagged.
 * Read them with `countOf`.
 */
export function valueCounts(items: Item[], me?: string): ValueCounts {
	const c = Object.fromEntries(COUNT_FACETS.map((k) => [k, new Map<string, number>()])) as ValueCounts;
	const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
	const mine = me?.toLowerCase();
	for (const it of items) {
		add(c.types, it.type ? it.type.toLowerCase() : 'none');
		add(c.priorities, it.priorityId ?? 'none');
		if (it.statusId) add(c.statuses, it.statusId);
		if (!it.assignees.length) add(c.assignees, 'unassigned');
		for (const a of new Set(it.assignees.map((x) => x.login.toLowerCase()))) add(c.assignees, a);
		if (mine && it.assignees.some((a) => a.login.toLowerCase() === mine)) add(c.assignees, 'me');
		for (const l of new Set(it.labels.map((x) => x.name.toLowerCase()))) add(c.labels, l);
		add(c.parents, it.parentId ?? 'none');
		for (const comp of new Set(componentsOf(it).map((x) => x.toLowerCase()))) add(c.components, comp);
		add(c.versions, it.milestone ? it.milestone.toLowerCase() : 'none');
		add(c.sprints, it.sprintId ?? 'none');
		if (it.author) add(c.reporters, it.author.login.toLowerCase());
		if (mine && it.author?.login.toLowerCase() === mine) add(c.reporters, 'me');
		add(c.flagged, String(isFlagged(it)));
	}
	return c;
}

const CASELESS: CountFacet[] = ['types', 'assignees', 'labels', 'components', 'versions', 'reporters'];
/** The count for one value, matching case the way the filter does. */
export function countOf(c: ValueCounts, facet: CountFacet, value: string): number {
	return c[facet].get(CASELESS.includes(facet) && value !== 'me' ? value.toLowerCase() : value) ?? 0;
}
