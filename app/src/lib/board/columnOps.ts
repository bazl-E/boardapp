// Column changes made from the board itself (rows 15, 183, 184): the same board config the board settings page
// writes, changed by column name (the board may hide the Kanban backlog column, so indexes differ).
import type { Board, BoardColumn, SpaceConfig, StatusCategory, StatusOption } from '@boardapp/shared';

export type ColumnResult = { ok: true; board: Board } | { ok: false; error: string };

const at = (board: Board, name: string) => board.columns.findIndex((c) => c.name === name);
const fail = (error: string): ColumnResult => ({ ok: false, error });

/** Rename a column; names stay unique (case-insensitive) and non-empty. */
export function renameColumn(board: Board, from: string, to: string): ColumnResult {
	const name = to.trim();
	const i = at(board, from);
	if (i < 0) return fail(`There is no column called ${from}.`);
	if (!name) return fail('A column needs a name.');
	if (name.length > 80) return fail('Column names are at most 80 characters.');
	if (board.columns.some((c, j) => j !== i && c.name.trim().toLowerCase() === name.toLowerCase())) return fail(`There is already a column called ${name}.`);
	const view = board.view?.collapsed?.includes(from) ? { ...board.view, collapsed: board.view.collapsed.map((c) => (c === from ? name : c)) } : board.view;
	return { ok: true, board: { ...board, columns: board.columns.map((c, j) => (j === i ? { ...c, name } : c)), ...(view ? { view } : {}) } };
}

/** Move a column one place left (-1) or right (1). */
export function moveColumn(board: Board, name: string, dir: -1 | 1): ColumnResult {
	const i = at(board, name);
	const j = i + dir;
	if (i < 0) return fail(`There is no column called ${name}.`);
	if (j < 0 || j >= board.columns.length) return fail(`${name} is already the ${dir < 0 ? 'first' : 'last'} column.`);
	const cols = [...board.columns];
	[cols[i], cols[j]] = [cols[j]!, cols[i]!];
	return { ok: true, board: { ...board, columns: cols } };
}

/** Set the work-in-progress limits of a column (null clears one). */
export function setColumnLimits(board: Board, name: string, min: number | null, max: number | null): ColumnResult {
	const i = at(board, name);
	if (i < 0) return fail(`There is no column called ${name}.`);
	for (const v of [min, max]) if (v != null && (!Number.isInteger(v) || v < 0 || v > 999)) return fail('Limits are whole numbers from 0 to 999.');
	if (min != null && max != null && min > max) return fail('The minimum is above the maximum.');
	return { ok: true, board: { ...board, columns: board.columns.map((c, j) => (j === i ? { ...c, min, max } : c)) } };
}

/** Add a column at the end that shows one status (made by `newStatusOptions` first). */
export function addStatusColumn(board: Board, name: string, statusId: string): ColumnResult {
	const n = name.trim();
	if (!n) return fail('A column needs a name.');
	if (board.columns.some((c) => c.name.trim().toLowerCase() === n.toLowerCase())) return fail(`There is already a column called ${n}.`);
	const col: BoardColumn = { name: n, statuses: [statusId], min: null, max: null };
	return { ok: true, board: { ...board, columns: [...board.columns.map((c) => ({ ...c, statuses: c.statuses.filter((s) => s !== statusId) })), col] } };
}

/** The status list with one new status (for PUT /spaces/:sid/statuses), or an error when the name is taken. */
export function newStatusOptions(
	statuses: StatusOption[],
	name: string,
	category: StatusCategory
): { ok: true; options: (Omit<StatusOption, 'id'> & { id?: string })[] } | { ok: false; error: string } {
	const n = name.trim();
	if (!n) return { ok: false, error: 'A status needs a name.' };
	if (statuses.some((s) => s.name.toLowerCase() === n.toLowerCase())) return { ok: false, error: `There is already a status called ${n}.` };
	const color = category === 'done' ? 'GREEN' : category === 'inprogress' ? 'BLUE' : 'GRAY';
	return { ok: true, options: [...statuses, { name: n, category, color }] };
}

/** The config patch that writes one board (the first board is the space's board). */
export function boardPatch(config: SpaceConfig, board: Board): Pick<SpaceConfig, 'boards'> {
	return { boards: config.boards.map((b) => (b.id === board.id ? board : b)) };
}
