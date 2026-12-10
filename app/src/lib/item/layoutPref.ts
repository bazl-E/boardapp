// Where work items open from the board, backlog and list (row 54): the side panel (default) or a centered dialog
// over a dimmed page. Plain helpers for the per-person choice (layout.svelte.ts keeps it as state).

export type ItemLayout = 'panel' | 'modal';

export const itemLayoutKey = (login: string) => `boardapp:item-layout:${login || 'anon'}`;

/** A stored choice, or the side panel. */
export function loadLayout(raw: string | null | undefined): ItemLayout {
	return raw === 'modal' ? 'modal' : 'panel';
}
