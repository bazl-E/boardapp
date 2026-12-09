import type { Item, SpaceDetail } from '@boardapp/shared';
import { api } from './api';

export const qk = {
	me: ['me'] as const,
	spaces: ['spaces'] as const,
	space: (sid: string) => ['space', sid] as const,
	items: (sid: string) => ['items', sid] as const,
	item: (iid: string) => ['item', iid] as const,
	comments: (iid: string) => ['comments', iid] as const,
	members: (sid: string) => ['members', sid] as const,
	labels: (sid: string) => ['labels', sid] as const,
	workTypes: (sid: string) => ['workTypes', sid] as const,
	components: (sid: string) => ['components', sid] as const,
	versions: (sid: string) => ['versions', sid] as const
};

/** Every item of a space (follows the cursor). */
export async function fetchAllItems(sid: string): Promise<Item[]> {
	const out: Item[] = [];
	let cursor: string | undefined;
	for (let i = 0; i < 50; i++) {
		const page = await api('GET /spaces/:sid/items', { params: { sid }, query: cursor ? { cursor } : {} });
		out.push(...page.items);
		if (!page.cursor) break;
		cursor = page.cursor;
	}
	return out;
}

export const fetchSpace = (sid: string): Promise<SpaceDetail> => api('GET /spaces/:sid', { params: { sid } });

/**
 * Replace one item inside the cached item list. Single-item responses carry `position: -1`
 * (only the list knows the global order), so the cached position is kept; a new item goes last.
 */
export function replaceItem(list: Item[] | undefined, item: Item): Item[] | undefined {
	if (!list) return list;
	const i = list.findIndex((x) => x.id === item.id);
	if (i < 0) {
		const position = item.position >= 0 ? item.position : list.reduce((m, x) => Math.max(m, x.position), 0) + 1;
		return [...list, { ...item, position }];
	}
	const copy = list.slice();
	copy[i] = item.position >= 0 ? item : { ...item, position: list[i]!.position };
	return copy;
}

export function patchItems(list: Item[], ids: string[] | Set<string>, patch: (it: Item) => Item): Item[] {
	const set = ids instanceof Set ? ids : new Set(ids);
	return list.map((it) => (set.has(it.id) ? patch(it) : it));
}

export function newRequestId(): string {
	return crypto.randomUUID();
}
