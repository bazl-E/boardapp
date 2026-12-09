// Mock side of inventory 56: reopen a completed sprint, order future sprints, hide (delete) a completed sprint.
// Only our config changes; the GitHub iteration stays, as on the Worker.
import type { Sprint, SpaceConfig } from '@boardapp/shared';

type State = { sprints: Sprint[]; config: SpaceConfig };

/** Returns a conflict message instead of changing anything when the change is not allowed. */
export function sprintMetaPatch(s: State, sp: Sprint, body: { state?: 'active'; order?: number; hidden?: boolean }): string | null {
	const meta = (s.config.sprints[sp.id] ??= { state: sp.state, goal: sp.goal ?? null, completedAt: sp.completedAt ?? null });
	if (body.state === 'active') {
		if (sp.state !== 'closed') return 'Only a completed sprint can be reopened';
		const other = s.sprints.find((x) => x.state === 'active');
		if (other && !s.config.boards[0]?.parallelSprints) return `Sprint "${other.title}" is active; complete it first`;
		sp.state = 'active';
		sp.completedAt = null;
		delete meta.hidden;
	}
	if (body.hidden !== undefined) {
		if (sp.state !== 'closed') return 'Only a completed sprint can be deleted this way';
		if (body.hidden) meta.hidden = true;
		else delete meta.hidden;
	}
	if (body.order !== undefined) meta.order = body.order;
	return null;
}
