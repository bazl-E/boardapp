import type { Item, ItemDetail } from '@boardapp/shared';
import { api } from '#lib/api.js';
import { copyBody, type CopyParts } from './copyItem';

export { ALL_PARTS, copyBody, rankTarget, type CopyParts } from './copyItem';

/** Create a copy of `src` and link the two as "relates to". Returns the new item. */
export async function copyItem(sid: string, src: Item & Partial<Pick<ItemDetail, 'body'>>, title: string, parts: CopyParts): Promise<Item> {
	const created = await api('POST /spaces/:sid/items', { params: { sid }, body: copyBody(src, title, parts, crypto.randomUUID()) });
	await api('POST /items/:iid/relates', { params: { iid: src.id }, body: { sid, issueId: created.id } });
	return created;
}
