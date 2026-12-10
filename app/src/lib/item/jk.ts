import type { Item } from '@boardapp/shared';
import { isTyping } from '#lib/ui.svelte.js';

/**
 * Jira's j and k: open the next or previous work item in the view's order in the side panel.
 * With no item open, j opens the first and k the last. Returns the item to open, or null.
 */
export function stepItem(e: KeyboardEvent, order: Item[], current: Item | undefined): Item | null {
	if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || (e.key !== 'j' && e.key !== 'k')) return null;
	// The centered item dialog (row 54) is not in the way: j and k step through items in it as in the side panel.
	if (document.querySelector('[role="dialog"][aria-modal="true"]:not([data-item-dialog])') || !order.length) return null;
	const i = current ? order.findIndex((x) => x.id === current.id) : -1;
	const next = e.key === 'j' ? (i < 0 ? 0 : Math.min(order.length - 1, i + 1)) : i < 0 ? order.length - 1 : Math.max(0, i - 1);
	const it = order[next];
	if (!it || it.id === current?.id) return null;
	e.preventDefault();
	return it;
}
