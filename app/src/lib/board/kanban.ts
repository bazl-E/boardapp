import type { Board, BoardColumn, Item, Sprint, StatusOption } from '@boardapp/shared';

export const DEFAULT_HIDE_DONE_DAYS = 14;

/**
 * Kanban backlog (inventory 15): when the board has `kanbanBacklog` on, its first column becomes the backlog.
 * The board shows the other columns, and the backlog page lists the first column's items, with a
 * "Selected for development" section holding the items in the next column.
 */
export function kanbanSplit(board: Pick<Board, 'type' | 'kanbanBacklog' | 'columns'>): {
	on: boolean;
	backlog: BoardColumn | null;
	selected: BoardColumn | null;
	boardColumns: BoardColumn[];
} {
	const on = board.type === 'kanban' && board.kanbanBacklog && board.columns.length >= 2;
	if (!on) return { on: false, backlog: null, selected: null, boardColumns: board.columns };
	return { on: true, backlog: board.columns[0]!, selected: board.columns[1]!, boardColumns: board.columns.slice(1) };
}

/** Days after which done items leave a Kanban board (0 = never). */
export function hideDoneDays(board: Pick<Board, 'type' | 'hideDoneAfterDays'>): number {
	if (board.type !== 'kanban') return 0;
	return board.hideDoneAfterDays ?? DEFAULT_HIDE_DONE_DAYS;
}

/**
 * Inventory 16: split items into the ones shown and the done ones closed more than `days` ago.
 * Done means a done-category status; an item without `closedAt` is kept (we cannot tell its age).
 */
export function splitOldDone(
	items: Item[],
	statuses: Pick<StatusOption, 'id' | 'category'>[],
	days: number,
	now = Date.now()
): { shown: Item[]; hidden: Item[] } {
	if (days <= 0) return { shown: items, hidden: [] };
	const done = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id));
	const cutoff = now - days * 86400_000;
	const shown: Item[] = [];
	const hidden: Item[] = [];
	for (const it of items) {
		const closed = it.closedAt ? Date.parse(it.closedAt) : NaN;
		if (it.statusId && done.has(it.statusId) && !Number.isNaN(closed) && closed < cutoff) hidden.push(it);
		else shown.push(it);
	}
	return { shown, hidden };
}

/** Inventory 58: the active sprints a board can show, and which one is picked (URL `sprint=`, else the first). */
export function pickSprint(sprints: Sprint[], parallel: boolean, wanted: string | null): { active: Sprint[]; current: Sprint | null } {
	const all = sprints.filter((s) => s.state === 'active');
	const active = parallel ? all : all.slice(0, 1);
	return { active, current: active.find((s) => s.id === wanted) ?? active[0] ?? null };
}
