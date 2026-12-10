import type { Sprint } from './domain';

/**
 * Automatic sprint start and complete (row 165). The hourly cron asks which sprint is due: an active sprint
 * whose end time has passed is completed first, then a future sprint whose start time has passed starts
 * (only when no other sprint is active, unless the board runs parallel sprints). One action per call.
 */
export type SprintAction = { kind: 'start' | 'complete'; sprint: Sprint };

export function dueSprintAction(sprints: Sprint[], now: number, parallel = false): SprintAction | null {
	const due = (at: string | null | undefined) => !!at && Number.isFinite(Date.parse(at)) && Date.parse(at) <= now;
	const ending = sprints.filter((s) => s.state === 'active' && s.auto && due(s.endAt)).sort((a, b) => Date.parse(a.endAt!) - Date.parse(b.endAt!));
	if (ending[0]) return { kind: 'complete', sprint: ending[0] };
	if (!parallel && sprints.some((s) => s.state === 'active')) return null;
	const starting = sprints.filter((s) => s.state === 'future' && s.auto && due(s.startAt)).sort((a, b) => Date.parse(a.startAt!) - Date.parse(b.startAt!));
	return starting[0] ? { kind: 'start', sprint: starting[0] } : null;
}

/** Last day of a sprint (YYYY-MM-DD). */
export function sprintLastDay(s: Pick<Sprint, 'startDate' | 'duration'>): string {
	const d = new Date(s.startDate + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + s.duration - 1);
	return d.toISOString().slice(0, 10);
}

/** Points and item count of the items in a sprint (the commitment snapshot taken at start). */
export function commitment(items: { sprintId: string | null; points: number | null }[], sprintId: string): { points: number; count: number } {
	const inSprint = items.filter((i) => i.sprintId === sprintId);
	return { points: inSprint.reduce((n, i) => n + (i.points ?? 0), 0), count: inSprint.length };
}
