import type { FieldWrite, Item, ItemDetail, SpaceDetail, User } from '@boardapp/shared';
import type { TransitionInput } from '@boardapp/shared/workflow';
import { toast } from '#lib/toast.svelte.js';
import { ui } from '#lib/ui.svelte.js';
import { membersFor, prepareMove } from './transition';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '#lib/api.js';
import { optimisticItem } from '#lib/optimistic.js';
import { qk, replaceItem } from '#lib/queries.js';
import { toastError } from '#lib/toast.svelte.js';

const fieldKey: Record<FieldWrite['field'], keyof Item> = { status: 'statusId', priority: 'priorityId', sprint: 'sprintId', points: 'points', due: 'dueDate' };

function afterSuccess(qc: QueryClient, sid: string, item: Item) {
	qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, item));
	qc.setQueryData<ItemDetail>(qk.item(item.id), (old) => (old ? { ...old, ...item, position: old.position } : old));
}

/** Patch the detail cache too, so the side panel shows the change at once. */
function patchDetail(qc: QueryClient, iid: string, p: Partial<ItemDetail>) {
	qc.setQueryData<ItemDetail>(qk.item(iid), (old) => (old ? { ...old, ...p } : old));
}

export function itemCategory(space: SpaceDetail, statusId: string | null) {
	return space.statuses.find((s) => s.id === statusId)?.category;
}

/** Drag result: new status (maybe unchanged) and the item it now sits after. Optimistic with rollback. */
export async function moveItem(
	qc: QueryClient,
	sid: string,
	item: Item,
	to: { statusId: string | null; afterItemId: string | null; position: number }
) {
	const statusChanged = to.statusId !== item.statusId;
	// Workflow rules (who may move, required fields): the space detail is cached by the space layout.
	let transition: TransitionInput | undefined;
	const space = qc.getQueryData<SpaceDetail>(qk.space(sid));
	if (statusChanged && to.statusId && space?.config.workflow.rules?.length) {
		const prep = await prepareMove(space, item, to.statusId, ui.me?.user.login ?? '', await membersFor(qc, sid));
		if (!prep.ok) {
			if (prep.reason === 'forbidden') toast(prep.message ?? 'The workflow does not allow this move', 'error');
			return undefined;
		}
		transition = prep.transition;
	}
	return optimisticItem<Item, Item>(
		qc,
		qk.items(sid),
		item.id,
		(x) => ({ ...x, statusId: to.statusId, position: to.position }),
		() =>
			api('POST /items/:iid/rank', {
				params: { iid: item.id },
				body: { sid, afterItemId: to.afterItemId, ...(statusChanged && to.statusId ? { statusOptionId: to.statusId } : {}), ...(transition ? { transition } : {}) }
			}),
		{
			// The response has no global position (-1): keep the optimistic one.
			onSuccess: (r) => afterSuccess(qc, sid, { ...r, position: r.position >= 0 ? r.position : to.position }),
			onError: (e) => toastError(e, `Could not move ${item.key}`)
		}
	);
}

export async function setField(qc: QueryClient, sid: string, item: Pick<Item, 'id' | 'key'>, write: FieldWrite, transition?: TransitionInput) {
	const k = fieldKey[write.field];
	const prevDetail = qc.getQueryData<ItemDetail>(qk.item(item.id));
	patchDetail(qc, item.id, { [k]: write.value } as Partial<ItemDetail>);
	const r = await optimisticItem<Item, Item>(
		qc,
		qk.items(sid),
		item.id,
		(x) => ({ ...x, [k]: write.value }),
		() => api('PATCH /items/:iid/fields', { params: { iid: item.id }, body: { sid, ...write, ...(transition ? { transition } : {}) } }),
		{
			onSuccess: (r) => afterSuccess(qc, sid, r),
			onError: (e) => {
				if (prevDetail) qc.setQueryData(qk.item(item.id), prevDetail);
				toastError(e, `Could not update ${item.key}`);
			}
		}
	);
	return r;
}

export type ItemPatch = { title?: string; body?: string; assignees?: string[]; labels?: string[]; milestone?: string | null; type?: string | null };

/** PATCH /items/:iid with an optimistic cache change. `local` is how the patch looks on the cached Item. */
export async function patchItem(qc: QueryClient, sid: string, item: Pick<Item, 'id' | 'key'>, patch: ItemPatch, local: Partial<Item>) {
	const prevDetail = qc.getQueryData<ItemDetail>(qk.item(item.id));
	patchDetail(qc, item.id, local as Partial<ItemDetail>);
	return optimisticItem<Item, Item>(
		qc,
		qk.items(sid),
		item.id,
		(x) => ({ ...x, ...local }),
		() => api('PATCH /items/:iid', { params: { iid: item.id }, body: { sid, ...patch } }),
		{
			onSuccess: (r) => {
				afterSuccess(qc, sid, r);
				if (patch.body !== undefined) qc.invalidateQueries({ queryKey: qk.item(item.id) });
			},
			onError: (e) => {
				if (prevDetail) qc.setQueryData(qk.item(item.id), prevDetail);
				toastError(e, `Could not update ${item.key}`);
			}
		}
	);
}

export function usersFor(logins: string[], known: User[]): User[] {
	return logins.map((l) => known.find((u) => u.login === l) ?? { login: l, name: null, avatarUrl: null });
}

/** Position between two neighbours, for the optimistic sort before the server answers. */
export function positionBetween(prev: Item | undefined, next: Item | undefined): number {
	if (prev && next) return (prev.position + next.position) / 2;
	if (prev) return prev.position + 1;
	if (next) return next.position - 1;
	return 0;
}
