// The board's inline composer (rows 4 and 5): what a new card gets from the composer's pickers and where it goes.
import type { FieldWrite, Item } from '@boardapp/shared';
import { positionBetween } from '#lib/item/actions.js';

export interface ComposerDraft {
	title: string;
	type: string;
	assignee: string;
	due: string;
}

/**
 * Where a card created in the gap before `list[gap]` goes: after the card above it in the Project order
 * (the rank logic of drag and drop), with an optimistic position between the two neighbours.
 * `gap` 0 or past the end means "no neighbour above": the card is added at the end, as the column's Create does.
 */
export function insertTarget(list: Item[], gap: number | null): { afterItemId?: string; position: number } {
	if (gap == null || gap <= 0 || gap > list.length) return { position: positionBetween(list[list.length - 1], undefined) };
	return { afterItemId: list[gap - 1]!.id, position: positionBetween(list[gap - 1], list[gap]) };
}

/** The create body fields for a column composer: status of the column, the sprint on screen, due date. */
export function composerFields(d: Pick<ComposerDraft, 'due'>, status: string | undefined, sprintId: string | null): FieldWrite[] {
	return [
		...(status ? [{ field: 'status' as const, value: status }] : []),
		...(sprintId ? [{ field: 'sprint' as const, value: sprintId }] : []),
		...(/^\d{4}-\d{2}-\d{2}$/.test(d.due) ? [{ field: 'due' as const, value: d.due }] : [])
	];
}
