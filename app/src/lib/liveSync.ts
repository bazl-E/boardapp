import { writing } from './pendingWrites';
import type { Item } from '@boardapp/shared';
import { api } from './api';
import { qk, replaceItem } from './queries';

/** The part of TanStack's QueryClient this file needs (tests use a small fake). */
export interface SyncCache {
	getQueryData<T>(key: readonly unknown[]): T | undefined;
	setQueryData<T>(key: readonly unknown[], updater: T | ((old: T | undefined) => T | undefined)): unknown;
	invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> | void;
}

/** At most this many ids per `GET /spaces/:sid/items?ids=` (the Worker's limit); more and the list is refetched. */
export const MAX_SINGLE_REFETCH = 100;

const fetchByIds = async (sid: string, ids: string[]): Promise<Item[]> =>
	(await api('GET /spaces/:sid/items', { params: { sid }, query: { ids: ids.join(',') } })).items;

/**
 * Refetch only the given items with one `GET /spaces/:sid/items?ids=` and merge them into the cached list
 * (REV-13). An id missing from the answer has left the space and is removed. Falls back to a full list
 * refetch when there are too many ids, the list is not loaded, an id is not in the list yet (a new item: its
 * place in the order is unknown) or the read fails. Returns what it did, for tests.
 */
export async function refreshItems(
	cache: SyncCache,
	sid: string,
	ids: string[],
	fetchMany: (sid: string, ids: string[]) => Promise<Item[]> = fetchByIds
): Promise<'none' | 'merged' | 'full'> {
	const unique = [...new Set(ids)];
	if (!unique.length) return 'none';
	for (const id of unique) void cache.invalidateQueries({ queryKey: qk.item(id) });
	const list = cache.getQueryData<Item[]>(qk.items(sid));
	const full = () => {
		void cache.invalidateQueries({ queryKey: qk.items(sid) });
		return 'full' as const;
	};
	if (!list || unique.length > MAX_SINGLE_REFETCH || unique.some((id) => !list.some((x) => x.id === id))) return full();
	let fresh: Item[];
	try {
		fresh = await fetchMany(sid, unique);
	} catch {
		return full();
	}
	const got = new Set(fresh.map((x) => x.id));
	cache.setQueryData<Item[]>(qk.items(sid), (old) => {
		let next = old?.filter((x) => got.has(x.id) || !unique.includes(x.id));
		// An item with a change in flight keeps what the person sees: this refresh may predate that change.
		for (const it of fresh) if (!writing(it.id)) next = replaceItem(next, it);
		return next;
	});
	return 'merged';
}
