// Copy a board's settings into another space (inventory 49). Status ids differ per space, so columns map by status name.
import type { Board, StatusOption } from '@boardapp/shared';

export function copyBoardTo(
	src: Board,
	srcStatuses: Pick<StatusOption, 'id' | 'name'>[],
	dstStatuses: Pick<StatusOption, 'id' | 'name'>[],
	dst: Board | undefined
): { board: Board; unmatched: string[] } {
	const byName = new Map(dstStatuses.map((s) => [s.name.toLowerCase(), s.id]));
	const unmatched = new Set<string>();
	const columns = src.columns.map((c) => ({
		...c,
		statuses: c.statuses.flatMap((id) => {
			const name = srcStatuses.find((s) => s.id === id)?.name;
			const to = name ? byName.get(name.toLowerCase()) : undefined;
			if (!to && name) unmatched.add(name);
			return to ? [to] : [];
		})
	}));
	const { id: _id, name: _name, ...rest } = src;
	return {
		board: { ...rest, id: dst?.id ?? 'b1', name: dst?.name ?? src.name, columns, customFilters: src.customFilters.map((f) => ({ ...f })) },
		unmatched: [...unmatched]
	};
}
