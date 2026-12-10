import type { Attachment, Comment, Item, ItemDetail } from '@boardapp/shared';
import { api } from '#lib/api.js';
import { uploadAttachment } from '#lib/attachments/upload.js';
import { cloneLinks, cloneParts, copiedComment, copyBody, type CloneOptions, type CopyParts } from './copyItem';
import { parseRelLinks, type RelKind } from './webLinks';

export { ALL_PARTS, cloneDefaults, copyBody, rankTarget, type CloneOptions, type CopyParts } from './copyItem';

/** Create a copy of `src` and link the two as "relates to". Returns the new item. */
export async function copyItem(sid: string, src: Item & Partial<Pick<ItemDetail, 'body'>>, title: string, parts: CopyParts): Promise<Item> {
	const created = await api('POST /spaces/:sid/items', { params: { sid }, body: copyBody(src, title, parts, crypto.randomUUID()) });
	await api('POST /items/:iid/relates', { params: { iid: src.id }, body: { sid, issueId: created.id } });
	return created;
}

export interface CloneExtras {
	/** Full list items, to copy children with their fields. */
	all: Item[];
	comments: Comment[];
	attachments: Attachment[];
	/** Records a marker link (clones, causes, duplicates) on both items. */
	addRel: (a: { id: string; key: string }, kind: RelKind, b: { id: string; key: string }) => Promise<void>;
}

/**
 * Clone with options (row 190): the copy itself, then what the dialog asked for. Each extra part is best effort:
 * the copy exists either way, and the parts that failed are returned so the person can be told.
 */
export async function cloneItem(sid: string, src: Item, d: ItemDetail, o: CloneOptions, x: CloneExtras): Promise<{ item: Item; failed: string[] }> {
	const created = await copyItem(sid, { ...src, body: d.body }, o.title.trim() || `${src.title} (copy)`, cloneParts(o));
	const failed: string[] = [];
	const step = async (name: string, run: () => Promise<unknown>) => {
		try {
			await run();
		} catch {
			if (!failed.includes(name)) failed.push(name);
		}
	};
	if (o.children)
		for (const ref of d.children) {
			const child = x.all.find((i) => i.id === ref.id);
			if (!child) continue;
			await step('sub-tasks', async () => {
				const cd = await api('GET /items/:iid', { params: { iid: child.id }, query: { sid } });
				const body = copyBody({ ...child, body: cd.body }, child.title, { ...cloneParts(o), parent: false }, crypto.randomUUID());
				await api('POST /spaces/:sid/items', { params: { sid }, body: { ...body, parentId: created.id } });
			});
		}
	if (o.links) {
		const l = cloneLinks(d, parseRelLinks(d.body));
		for (const id of l.blockedBy) await step('links', () => api('POST /items/:iid/blocked-by', { params: { iid: created.id }, body: { sid, issueId: id } }));
		for (const id of l.blocking) await step('links', () => api('POST /items/:iid/blocked-by', { params: { iid: id }, body: { sid, issueId: created.id } }));
		for (const r of l.rels) await step('links', () => x.addRel(created, r.kind, { id: r.id, key: r.key }));
	}
	if (o.comments) for (const c of x.comments) await step('comments', () => api('POST /items/:iid/comments', { params: { iid: created.id }, body: { sid, body: copiedComment(c, src.key) } }));
	if (o.attachments)
		for (const a of x.attachments)
			await step('attachments', async () => {
				const res = await fetch(a.url);
				if (!res.ok) throw new Error(`${res.status}`);
				await uploadAttachment(created.id, await res.blob(), { name: a.name, sid });
			});
	return { item: created, failed };
}
