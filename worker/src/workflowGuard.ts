import { allowedTargets } from '@boardapp/shared/workflow';
import { conflict } from './errors';
import { statuses, toItem, type GhIssue, type GhValues, type SpaceCtx } from './space';

const nameOf = (s: SpaceCtx, id: string | null) => (id ? (statuses(s).find((o) => o.id === id)?.name ?? id) : 'no status');

/** Throws 409 `workflow_blocked` when the space workflow does not allow this item to move to `toStatusId`. */
export function assertTransition(s: SpaceCtx, issue: GhIssue, pi: GhValues, toStatusId: string | null | undefined): void {
	if (!toStatusId || (s.config.workflow.mode !== 'restricted' && !s.config.workflow.byType)) return;
	const item = toItem(s.config, s.keyRepos, issue, pi);
	const err = transitionError(s, item.type, item.statusId, toStatusId);
	if (err) throw err;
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
