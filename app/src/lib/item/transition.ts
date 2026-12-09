import type { Item, SpaceDetail, User } from '@boardapp/shared';
import type { TransitionInput } from '@boardapp/shared/workflow';
import { assignOnMove, mayMove, requiredFields, rulesFor, allowedText } from '@boardapp/shared/workflow';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '#lib/api.js';
import { qk } from '#lib/queries.js';
import { toast } from '#lib/toast.svelte.js';
import { setField } from './actions';
import { askTransition } from './transitionScreen.svelte';
import { moveTargets, roleFor, type MoveItem } from './moveRules';

export { moveTargets, roleFor };
type Mini = MoveItem;

export type MovePrep = { ok: true; transition?: TransitionInput } | { ok: false; reason: 'forbidden' | 'cancelled'; message?: string };

/**
 * Before a status change: checks who may move and opens the transition screen for required fields.
 * `ok: true` with the input to send along (none when no rule applies).
 */
export async function prepareMove(space: SpaceDetail, item: Mini, to: string, me: string, members: User[] = []): Promise<MovePrep> {
	const rules = rulesFor(space.config, item.type, item.statusId, to);
	if (!rules.length || to === item.statusId) return { ok: true };
	const toName = space.statuses.find((s) => s.id === to)?.name ?? 'that status';
	const fromName = space.statuses.find((s) => s.id === item.statusId)?.name ?? 'no status';
	if (!mayMove(rules, roleFor(space, item), me))
		return { ok: false, reason: 'forbidden', message: `Only ${allowedText(rules)} can move items from "${fromName}" to "${toName}"` };
	const toDone = space.statuses.find((s) => s.id === to)?.category === 'done';
	const fields = requiredFields(rules, { toDone, hasAssignee: item.assignees.length > 0, autoAssign: assignOnMove(rules, me, item.author?.login) });
	if (!fields.length) return { ok: true };
	const input = await askTransition({ itemKey: item.key, toName, fields, members });
	return input ? { ok: true, transition: input } : { ok: false, reason: 'cancelled' };
}

/** Members for the transition screen's assignee list: the cached list, else one fetch. */
export async function membersFor(qc: QueryClient, sid: string): Promise<User[]> {
	const cached = qc.getQueryData<{ users: User[] }>(qk.members(sid));
	if (cached) return cached.users;
	try {
		return await qc.fetchQuery({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), staleTime: 300_000 }).then((d) => d.users);
	} catch {
		return [];
	}
}

/** Status change with the workflow rules: refuses a forbidden move with a toast, asks for required fields, then writes. */
export async function changeStatus(qc: QueryClient, sid: string, space: SpaceDetail, item: Mini, to: string, me: string): Promise<boolean> {
	const prep = await prepareMove(space, item, to, me, space.config.workflow.rules?.length ? await membersFor(qc, sid) : []);
	if (!prep.ok) {
		if (prep.reason === 'forbidden') toast(prep.message ?? 'The workflow does not allow this move', 'error');
		return false;
	}
	const r = await setField(qc, sid, item, { field: 'status', value: to }, prep.transition);
	if (r && prep.transition?.comment) qc.invalidateQueries({ queryKey: qk.comments(item.id) });
	if (r && (prep.transition || space.config.workflow.rules?.length)) qc.invalidateQueries({ queryKey: qk.item(item.id) });
	return !!r;
}
