import type { SpaceDetail, Sprint } from '@boardapp/shared';
import { qk } from '../queries';

/** The part of the TanStack QueryClient the sprint refresh needs (a fake in tests). */
export interface SprintCache {
	setQueryData<T>(key: readonly unknown[], updater: (old: T | undefined) => T | undefined): unknown;
	invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<unknown> | unknown;
}

/** The space with `sprint` put in (replacing the one with the same id), sorted by start date. */
export function withSprint(space: SpaceDetail, sprint: Sprint): SpaceDetail {
	const rest = space.sprints.filter((s) => s.id !== sprint.id);
	return { ...space, sprints: [...rest, sprint].sort((a, b) => a.startDate.localeCompare(b.startDate)) };
}

/**
 * Run a sprint request from a dialog. On success the change is shown and refetched and `ok` is true
 * (the dialog closes); on failure nothing is changed in the cache and the error is handed back so the
 * dialog shows the server's message inline and stays open.
 */
export async function sprintAction(
	qc: SprintCache,
	sid: string,
	run: () => Promise<Sprint | null | undefined>
): Promise<{ ok: true; sprint: Sprint | null } | { ok: false; error: unknown }> {
	let sprint: Sprint | null;
	try {
		sprint = (await run()) ?? null;
	} catch (error) {
		return { ok: false, error };
	}
	await afterSprintChange(qc, sid, { sprint });
	return { ok: true, sprint };
}

/**
 * After a sprint is created, started, completed, edited or deleted: show the change at once in the
 * cached space (the backlog and board read it), then refetch the space and the items so every
 * other sprint the Worker moved (cut, pushed later) and every item's sprint come back fresh.
 */
export async function afterSprintChange(qc: SprintCache, sid: string, change: { sprint?: Sprint | null; removedId?: string } = {}): Promise<void> {
	const { sprint, removedId } = change;
	if (sprint || removedId)
		qc.setQueryData<SpaceDetail>(qk.space(sid), (old) => {
			if (!old) return old;
			const next = sprint ? withSprint(old, sprint) : old;
			return removedId ? { ...next, sprints: next.sprints.filter((s) => s.id !== removedId) } : next;
		});
	await Promise.all([qc.invalidateQueries({ queryKey: qk.space(sid) }), qc.invalidateQueries({ queryKey: qk.items(sid) })]);
}
