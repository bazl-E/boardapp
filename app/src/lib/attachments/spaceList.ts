// Attachments tab: the space's attachments joined with the items the space already loaded.
import type { Item, SpaceAttachment } from '@boardapp/shared';

export interface SpaceAttachmentRow {
	a: SpaceAttachment;
	/** The item it belongs to, when the space's item list has it (archived or closed-and-gone items may not). */
	item: Pick<Item, 'id' | 'key' | 'title'> | null;
}

export type KindFilter = 'all' | SpaceAttachment['kind'];

/** Join by repository and issue number, filter by kind and text (file name, item key or title), biggest item numbers first. */
export function spaceAttachmentRows(list: SpaceAttachment[], items: Pick<Item, 'id' | 'key' | 'title' | 'repoName' | 'number'>[], kind: KindFilter = 'all', text = ''): SpaceAttachmentRow[] {
	const byRef = new Map(items.map((it) => [`${it.repoName.toLowerCase()}#${it.number}`, it]));
	const t = text.trim().toLowerCase();
	return list
		.map((a) => {
			const it = byRef.get(`${a.repo.toLowerCase()}#${a.number}`);
			return { a, item: it ? { id: it.id, key: it.key, title: it.title } : null };
		})
		.filter((r) => kind === 'all' || r.a.kind === kind)
		.filter((r) => !t || `${r.a.name} ${r.item?.key ?? ''} ${r.item?.title ?? ''}`.toLowerCase().includes(t))
		.sort((x, y) => y.a.number - x.a.number || x.a.name.localeCompare(y.a.name));
}

/** Item page path inside a space: `APP-4` gives `/s/APP/item/4`, `APP-web-4` gives `/s/APP/item/web-4`. */
export function itemPath(spaceKey: string, itemKey: string): string {
	const seg = itemKey.toUpperCase().startsWith(spaceKey.toUpperCase() + '-') ? itemKey.slice(spaceKey.length + 1) : itemKey;
	return `/s/${spaceKey}/item/${encodeURIComponent(seg)}`;
}
