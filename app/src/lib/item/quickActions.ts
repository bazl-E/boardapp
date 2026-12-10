// Item actions shared by the item view and the board's card menu (flag, labels, parent, link, archive, delete,
// remove from sprint), so both write GitHub the same way and keep the caches in step.
import type { Item, ItemDetail, Label } from '@boardapp/shared';
import { isFlagged } from '@boardapp/shared';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '#lib/api.js';
import { qk } from '#lib/queries.js';
import { toast, toastError } from '#lib/toast.svelte.js';
import { patchItem, setField } from './actions';
import { setRel } from './itemRels';
import { REL_KINDS, type RelKind } from './webLinks';

export const FLAG_LABEL = 'flagged';

/** Label names after flagging (on) or unflagging an item; other labels are kept. */
export function flagLabels(it: Pick<Item, 'labels'>, on: boolean): string[] {
	const names = it.labels.map((l) => l.name).filter((n) => n !== FLAG_LABEL);
	return on ? [...names, FLAG_LABEL] : names;
}

/** Replace an item's labels (names), known labels give the colours of the optimistic chips. */
export function setItemLabels(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key'>, names: string[], known: Label[] = []) {
	const labels = names.map((n) => known.find((l) => l.name === n) ?? { name: n, color: 'ededed' });
	return patchItem(qc, sid, it, { labels: names }, { labels, flagged: names.includes(FLAG_LABEL) });
}

/** Flag or unflag; a flag note (optional) is posted as a comment, like the item view does. */
export async function setFlag(qc: QueryClient, sid: string, it: Item, on: boolean, note = '', known: Label[] = []) {
	await setItemLabels(qc, sid, it, flagLabels(it, on), known);
	const text = note.trim();
	if (!on || !text) return;
	try {
		await api('POST /items/:iid/comments', { params: { iid: it.id }, body: { sid, body: `:triangular_flag_on_post: Flag added\n\n${text}` } });
		qc.invalidateQueries({ queryKey: qk.comments(it.id) });
	} catch (e) {
		toastError(e, 'Flagged, but could not add the comment');
	}
}
export const toggleFlag = (qc: QueryClient, sid: string, it: Item, known: Label[] = []) => setFlag(qc, sid, it, !isFlagged(it), '', known);

/** Make `parentId` the item's parent, or remove its parent (null). Returns true on success. */
export async function setParentOf(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key' | 'parentId'>, parentId: string | null): Promise<boolean> {
	try {
		if (parentId) await api('POST /items/:iid/children', { params: { iid: parentId }, body: { sid, childId: it.id } });
		else if (it.parentId) await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: it.id }, query: { sid } });
		qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === it.id ? { ...x, parentId } : x)));
		qc.setQueryData<ItemDetail>(qk.item(it.id), (old) => (old ? { ...old, parentId, ...(parentId ? {} : { parent: null }) } : old));
		qc.invalidateQueries({ queryKey: qk.item(it.id) });
		return true;
	} catch (e) {
		toastError(e, 'Could not change the parent');
		return false;
	}
}

export type LinkKind = 'blockedBy' | 'blocking' | 'relates' | RelKind;
export const LINK_KINDS: { id: LinkKind; label: string }[] = [
	{ id: 'blocking', label: 'blocks' },
	{ id: 'blockedBy', label: 'is blocked by' },
	{ id: 'relates', label: 'relates to' },
	...REL_KINDS.map((k) => ({ id: k, label: k }))
];
const isRel = (k: LinkKind): k is RelKind => (REL_KINDS as string[]).includes(k);

/** Link two items (GitHub issue dependencies, a "relates" comment, or body markers for clones and causes). */
export async function linkItems(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key'>, kind: LinkKind, target: Pick<Item, 'id' | 'key'>): Promise<boolean> {
	try {
		if (isRel(kind)) await setRel(qc, sid, it, kind, target, 'add');
		else if (kind === 'relates') await api('POST /items/:iid/relates', { params: { iid: it.id }, body: { sid, issueId: target.id } });
		else if (kind === 'blockedBy') await api('POST /items/:iid/blocked-by', { params: { iid: it.id }, body: { sid, issueId: target.id } });
		else await api('POST /items/:iid/blocked-by', { params: { iid: target.id }, body: { sid, issueId: it.id } });
		qc.invalidateQueries({ queryKey: qk.item(it.id) });
		qc.invalidateQueries({ queryKey: qk.item(target.id) });
		return true;
	} catch (e) {
		toastError(e, 'Could not add the link');
		return false;
	}
}

/** Archive with an Undo toast. Returns true when archived. */
export async function archiveItem(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key'>): Promise<boolean> {
	try {
		await api('POST /items/:iid/archive', { params: { iid: it.id }, body: { sid } });
		qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it.id));
		toast(`${it.key} archived`, 'info', {
			label: 'Undo',
			run: async () => {
				await api('DELETE /items/:iid/archive', { params: { iid: it.id }, query: { sid } });
				qc.invalidateQueries({ queryKey: qk.items(sid) });
			}
		});
		return true;
	} catch (e) {
		toastError(e, 'Could not archive');
		return false;
	}
}

/** Delete for good (the caller confirms first). Returns true when deleted. */
export async function deleteItem(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key'>): Promise<boolean> {
	try {
		await api('DELETE /items/:iid', { params: { iid: it.id }, query: { sid } });
		qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it.id));
		toast(`${it.key} deleted`);
		return true;
	} catch (e) {
		toastError(e, 'Could not delete');
		return false;
	}
}

/** Take an item out of its sprint (back to the backlog). */
export async function removeFromSprint(qc: QueryClient, sid: string, it: Pick<Item, 'id' | 'key'>) {
	const r = await setField(qc, sid, it, { field: 'sprint', value: null });
	if (r) toast(`${it.key} moved to the backlog`);
	return r;
}

/** Copy text and say so (clipboard errors are ignored: some browsers block it). */
export function copyText(text: string, message: string): Promise<void> {
	return (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'))).then(
		() => void toast(message),
		() => void toast('Could not copy: your browser blocked the clipboard', 'error')
	);
}
