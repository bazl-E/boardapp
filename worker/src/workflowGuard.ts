import type { TransitionInput } from '@boardapp/shared/workflow';
import { allowedTargets, checkMove, repoRole, rulesFor } from '@boardapp/shared/workflow';
import { DOCS } from './gql-docs';
import { conflict } from './errors';
import { categoryOf, statuses, toItem, type GhIssue, type GhValues, type SpaceCtx } from './space';

const nameOf = (s: SpaceCtx, id: string | null) => (id ? (statuses(s).find((o) => o.id === id)?.name ?? id) : 'no status');

/** What a status write does after the move: assign someone, post the transition comment, set the close reason. */
export interface MovePlan {
	assign: string | null;
	comment: string | null;
	resolution: 'completed' | 'not_planned' | null;
}

/** Who moves and what they gave on the transition screen. Without it the rules see an unknown mover with no role. */
export interface Mover {
	login: string;
	input?: TransitionInput | null;
}

/**
 * Throws 409 when the space workflow does not allow this item to move to `toStatusId`:
 * `workflow_blocked` (no such transition), `workflow_forbidden` (a rule limits who moves),
 * `workflow_fields` (a rule needs fields the request did not give). Returns what to do after the write.
 */
export function assertTransition(s: SpaceCtx, issue: GhIssue, pi: GhValues, toStatusId: string | null | undefined, mover?: Mover): MovePlan | null {
	const wf = s.config.workflow;
	if (!toStatusId || (wf.mode !== 'restricted' && !wf.byType && !wf.rules?.length)) return null;
	const item = toItem(s.config, s.keyRepos, issue, pi);
	if (item.statusId === toStatusId) return null;
	const err = transitionError(s, item.type, item.statusId, toStatusId);
	if (err) throw err;
	if (!rulesFor(s.config, item.type, item.statusId, toStatusId).length) return null;
	const repo = s.project.repositories.nodes.find((r) => r.id === issue.repository.id);
	const r = checkMove(s.config, {
		type: item.type,
		from: item.statusId,
		to: toStatusId,
		fromName: nameOf(s, item.statusId),
		toName: nameOf(s, toStatusId),
		toDone: categoryOf(s, toStatusId) === 'done',
		role: repoRole(repo?.viewerPermission),
		login: mover?.login ?? '',
		reporter: issue.author?.login ?? null,
		hasAssignee: issue.assignees.nodes.length > 0,
		input: mover?.input
	});
	if (!r.ok) {
		const e = conflict(r.message, { from: item.statusId, to: toStatusId, missing: r.missing });
		e.code = r.code;
		throw e;
	}
	const assign = r.assign && !issue.assignees.nodes.some((a) => a.login.toLowerCase() === r.assign!.toLowerCase()) ? r.assign : null;
	const comment = mover?.input?.comment?.trim() || null;
	const resolution = categoryOf(s, toStatusId) === 'done' ? (mover?.input?.resolution ?? null) : null;
	return assign || comment || resolution ? { assign, comment, resolution } : null;
}

/** Runs a move plan after the status write. Assignee and comment errors are passed on; the close reason is best effort. */
export async function applyMovePlan(s: SpaceCtx, issue: GhIssue, plan: MovePlan | null): Promise<void> {
	if (!plan) return;
	const path = `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}`;
	if (plan.assign) await s.github.rest('POST', `${path}/assignees`, { assignees: [plan.assign] });
	if (plan.comment) await s.github.graphql(DOCS.AddComment, { id: issue.id, body: plan.comment });
	if (plan.resolution === 'not_planned') await s.github.rest('PATCH', path, { state: 'closed', state_reason: 'not_planned' }).catch(() => undefined);
}

/** The 409 for a blocked move, or null when allowed. */
export function transitionError(s: SpaceCtx, typeName: string | null, fromStatusId: string | null, toStatusId: string) {
	const allowed = allowedTargets(s.config, typeName, fromStatusId);
	if (allowed === 'all' || allowed.has(toStatusId)) return null;
	const e = conflict(`The workflow does not allow moving from "${nameOf(s, fromStatusId)}" to "${nameOf(s, toStatusId)}"`, {
		from: fromStatusId,
		to: toStatusId,
		allowed: [...allowed]
	});
	e.code = 'workflow_blocked';
	return e;
}
