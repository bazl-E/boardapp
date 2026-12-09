// Inventory 32: o (open the selected item), e (edit its estimate), n and p (first item of the next or previous
// column on the board, or sprint on the backlog).
export type ViewKey = 'o' | 'e' | 'n' | 'p';

/** Same rule as `isTyping` in ui.svelte (kept here so this module has no rune state and unit tests can load it). */
function typing(e: KeyboardEvent): boolean {
	const t = e.target as HTMLElement | null;
	return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
}

export function viewKey(e: KeyboardEvent): ViewKey | null {
	if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return null;
	if (e.key !== 'o' && e.key !== 'e' && e.key !== 'n' && e.key !== 'p') return null;
	if (document.querySelector('[role="dialog"][aria-modal="true"]')) return null;
	return e.key;
}

/**
 * The first item of the next (dir 1) or previous (-1) non-empty list, from the list holding `currentId`.
 * With nothing selected, n starts at the first non-empty list and p at the last.
 */
export function stepList<T extends { id: string }>(lists: T[][], currentId: string | undefined, dir: 1 | -1): T | null {
	const at = currentId ? lists.findIndex((l) => l.some((x) => x.id === currentId)) : -1;
	let i = at < 0 ? (dir === 1 ? 0 : lists.length - 1) : at + dir;
	for (; i >= 0 && i < lists.length; i += dir) if (lists[i]!.length) return lists[i]![0]!;
	return null;
}

/** Focus the item view's story points field once the side panel shows it. */
export function focusEstimate(itemId: string, tries = 40) {
	const el = document.getElementById(`f-points-${itemId}`) as HTMLElement | null;
	if (el) {
		el.focus();
		if (el instanceof HTMLInputElement) el.select();
		return;
	}
	if (tries > 0) setTimeout(() => focusEstimate(itemId, tries - 1), 50);
}
