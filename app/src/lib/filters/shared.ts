// Inventory 78: copy a filter, and shared filters stored in the space config (`sharedFilters`), visible to everyone in the space.
import type { SpaceConfig } from '@boardapp/shared';

export type SharedFilter = SpaceConfig['sharedFilters'][number];

/** "Copy of X", then "Copy of X (2)", ... so the name stays unique among `taken`. */
export function copyName(name: string, taken: string[]): string {
	const lower = new Set(taken.map((t) => t.toLowerCase()));
	const base = `Copy of ${name}`;
	if (!lower.has(base.toLowerCase())) return base;
	for (let i = 2; ; i++) if (!lower.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
}

/** Add (or replace by name) a shared filter. */
export function addShared(list: SharedFilter[], f: { name: string; query: string }, owner: string | undefined, id: string): SharedFilter[] {
	const rest = list.filter((x) => x.name.toLowerCase() !== f.name.toLowerCase());
	return [...rest, { id, name: f.name, query: f.query, ...(owner ? { owner } : {}) }];
}

export function removeShared(list: SharedFilter[], id: string): SharedFilter[] {
	return list.filter((x) => x.id !== id);
}

/** Only search filters can be shared (board filters hold a board URL and a space of their own). */
export const shareable = (query: string) => !query.startsWith('?');
