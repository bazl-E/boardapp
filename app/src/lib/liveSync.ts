import { Item, type ItemDetail } from '@boardapp/shared';
import { api } from './api';
import { qk, replaceItem } from './queries';

/** The part of TanStack's QueryClient this file needs (tests use a small fake). */
export interface SyncCache {
	getQueryData<T>(key: readonly unknown[]): T | undefined;
	setQueryData<T>(key: readonly unknown[], updater: T | ((old: T | undefined) => T | undefined)): unknown;
	invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void> | void;
}

/** More hinted ids than this and one list refetch is cheaper than one request per item. */
export const MAX_SINGLE_REFETCH = 10;

const fetchDetail = (sid: string, iid: string): Promise<ItemDetail> => api('GET /items/:iid', { params: { iid }, query: { sid } });

/**
 * Refetch only the given items and merge them into the cached list (REV-13). Falls back to a full list
 * refetch when there are many ids, the list is not loaded, an id is not in the list yet (a new item: its
 * place in the order is unknown) or a read fails (for example the item left the space).
 * Returns what it did, for tests and logging.
 */
export async function refreshItems(
	cache: SyncCache,
	sid: string,
	ids: string[],
	fetchOne: (sid: string, iid: string) => Promise<ItemDetail> = fetchDetail
): Promise<'none' | 'merged' | 'full'> {
	const unique = [...new Set(ids)];
	if (!unique.length) return 'none';
	const list = cache.getQueryData<Item[]>(qk.items(sid));
	const full = () => {
		void cache.invalidateQueries({ queryKey: qk.items(sid) });
		return 'full' as const;
	};
	if (!list || unique.length > MAX_SINGLE_REFETCH || unique.some((id) => !list.some((x) => x.id === id))) {
		for (const id of unique) void cache.invalidateQueries({ queryKey: qk.item(id) });
		return full();
	}
	let details: ItemDetail[];
	try {
		details = await Promise.all(unique.map((id) => fetchOne(sid, id)));
	} catch {
		return full();
	}
	for (const d of details) {
		// Item.parse drops the detail-only fields (body, timeline, ...) so the list cache keeps its shape.
		const item = Item.parse(d);
		cache.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, item));
		cache.setQueryData<ItemDetail>(qk.item(d.id), d);
	}
	return 'merged';
}
