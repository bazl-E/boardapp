import type { SavedFilter, Space } from '@boardapp/shared';
import { FILTER_PARAMS } from '../filterUrl';

/**
 * Personal saved filters (D1). Two kinds share the `query` column:
 * - a search filter holds query-language text and opens `/search?mode=query&q=...`;
 * - a board filter holds the board's URL filter (starts with `?`, for example `?a=me&type=Bug`) and a `spaceId`,
 *   and opens that space's board with those filters.
 */
export const savedFiltersKey = ['filters'] as const;

export function isBoardFilter(f: Pick<SavedFilter, 'query'>): boolean {
	return f.query.startsWith('?');
}

/** The board filter part of a URL search string (only filter params, no `item`, `sort` or lanes). */
export function boardFilterQuery(search: Pick<URLSearchParams, 'get'>): string {
	const out = new URLSearchParams();
	for (const p of FILTER_PARAMS) {
		const v = search.get(p);
		if (v) out.set(p, v);
	}
	const s = out.toString();
	return s ? `?${s}` : '';
}

export function savedFilterHref(f: Pick<SavedFilter, 'query' | 'spaceId'>, spaces: Pick<Space, 'id' | 'key'>[], view: 'board' | 'backlog' | 'list' = 'board'): string {
	if (isBoardFilter(f)) {
		const key = spaces.find((s) => s.id === f.spaceId)?.key;
		return key ? `/s/${key}/${view}${f.query}` : '/filters';
	}
	return `/search?mode=query&q=${encodeURIComponent(f.query)}`;
}

/** Starred first, then by name. */
export function sortFilters<T extends Pick<SavedFilter, 'name' | 'starred'>>(list: T[]): T[] {
	return [...list].sort((a, b) => Number(b.starred) - Number(a.starred) || a.name.localeCompare(b.name));
}
