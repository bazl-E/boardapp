import { componentsOf, filterItems, isFieldLabel, type Item, type SpaceDetail } from '@boardapp/shared';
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
