/**
 * Onboarding cards (live recon row 148): a short first-visit tour of a space. Each card points at one part of
 * the screen (found by its `data-tour` selector); a card whose target is not on the page shows in the middle.
 *
 * Shown once per person (localStorage), only at desktop widths and only on a space page. Automated browsers
 * (navigator.webdriver, so every Playwright run) never get it on their own: a test opts in with TOUR_TEST_KEY,
 * or opens it from the profile menu like anyone who wants to see it again.
 */

export interface TourStep {
	id: string;
	title: string;
	text: string;
	/** CSS selector of the element the card points at (the first visible match). */
	target: string;
}

export const TOUR_STEPS: TourStep[] = [
	{ id: 'create', title: 'Create work', text: 'Add a story, task or bug here, or press C anywhere. It becomes an issue in the space\'s GitHub repository.', target: '[data-tour="create"]' },
	{ id: 'board', title: 'The board', text: 'Work moves across the columns as its status changes. Drag a card to move it.', target: '[data-tour="tab-board"]' },
	{ id: 'backlog', title: 'The backlog', text: 'Plan sprints here: rank the work, drag items into a sprint, then start it.', target: '[data-tour="tab-backlog"]' },
	{ id: 'filters', title: 'Filters', text: 'Narrow down by text, people, labels and quick filters. Filters stay in the address, so you can share them.', target: '[data-tour="filters"]' },
	{ id: 'item', title: 'Item details', text: 'Open a card to see and edit everything about it in the side panel: description, fields, links and comments.', target: '[data-tour-item]' },
	{ id: 'shortcuts', title: 'Keyboard shortcuts', text: 'Press ? for every shortcut. You can replay this tour from your profile menu.', target: '[data-tour="profile"]' }
];

export const TOUR_SEEN_KEY = 'boardapp:tour-seen';
/** Set to "1" by a test that wants the automatic first-visit tour in an automated browser. */
export const TOUR_TEST_KEY = 'boardapp:tour-test';
/** Narrower screens get no tour (the targets fold away on phones and small tablets). */
export const TOUR_MIN_WIDTH = 1024;

function read(storage: Pick<Storage, 'getItem'> | null | undefined, key: string): string | null {
	try {
		return storage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

export function markTourSeen(storage: Pick<Storage, 'setItem'> | null | undefined): void {
	try {
		storage?.setItem(TOUR_SEEN_KEY, new Date().toISOString());
	} catch {
		/* storage unavailable: the tour may show again next time */
	}
}

/** Should the tour start by itself on this page load? */
export function shouldAutoStart(o: { storage: Pick<Storage, 'getItem'> | null | undefined; webdriver: boolean; width: number; path: string }): boolean {
	if (!o.path.startsWith('/s/')) return false;
	if (o.width < TOUR_MIN_WIDTH) return false;
	if (o.webdriver && read(o.storage, TOUR_TEST_KEY) !== '1') return false;
	return read(o.storage, TOUR_SEEN_KEY) === null;
}

export interface Box {
	top: number;
	left: number;
	width: number;
	height: number;
}

/**
 * Where the card goes: below the target when it fits, else above, else beside it; always inside the viewport
 * with a margin. Without a target the card sits in the middle.
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }, gap = 12, margin = 16): { top: number; left: number; side: 'below' | 'above' | 'right' | 'left' | 'center' } {
	const clampX = (x: number) => Math.max(margin, Math.min(x, view.width - card.width - margin));
	const clampY = (y: number) => Math.max(margin, Math.min(y, view.height - card.height - margin));
	if (!target) return { top: clampY((view.height - card.height) / 2), left: clampX((view.width - card.width) / 2), side: 'center' };
	const cx = target.left + target.width / 2 - card.width / 2;
	const below = target.top + target.height + gap;
	if (below + card.height + margin <= view.height) return { top: below, left: clampX(cx), side: 'below' };
	const above = target.top - gap - card.height;
	if (above >= margin) return { top: above, left: clampX(cx), side: 'above' };
	const right = target.left + target.width + gap;
	if (right + card.width + margin <= view.width) return { top: clampY(target.top), left: right, side: 'right' };
	return { top: clampY(target.top), left: clampX(target.left - gap - card.width), side: 'left' };
}

/** The first visible element for a selector (hidden copies, such as phone-only buttons, are skipped). */
export function findTarget(doc: Pick<Document, 'querySelectorAll'>, selector: string): HTMLElement | null {
	for (const el of doc.querySelectorAll<HTMLElement>(selector)) {
		const r = el.getBoundingClientRect();
		if (r.width > 0 && r.height > 0) return el;
	}
	return null;
}
