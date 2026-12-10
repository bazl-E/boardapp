import { describe, expect, it } from 'vitest';
import { markTourSeen, placeCard, shouldAutoStart, TOUR_SEEN_KEY, TOUR_STEPS, TOUR_TEST_KEY } from '../src/lib/shell/tour';

const store = (init: Record<string, string> = {}) => {
	const m = new Map(Object.entries(init));
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
const base = { webdriver: false, width: 1280, path: '/s/APP/board' };

describe('onboarding tour', () => {
	it('has 5 to 7 cards covering create, board, backlog, filters, the item panel and shortcuts', () => {
		expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(5);
		expect(TOUR_STEPS.length).toBeLessThanOrEqual(7);
		expect(TOUR_STEPS.map((s) => s.id)).toEqual(['create', 'board', 'backlog', 'filters', 'item', 'shortcuts']);
	});

	it('starts once per person, on a space page, at desktop widths, never in automated browsers unless a test asks', () => {
		const s = store();
		expect(shouldAutoStart({ ...base, storage: s })).toBe(true);
		markTourSeen(s);
		expect(s.m.has(TOUR_SEEN_KEY)).toBe(true);
		expect(shouldAutoStart({ ...base, storage: s })).toBe(false);

		expect(shouldAutoStart({ ...base, storage: store(), path: '/for-you' })).toBe(false);
		expect(shouldAutoStart({ ...base, storage: store(), width: 900 })).toBe(false);
		expect(shouldAutoStart({ ...base, storage: store(), webdriver: true })).toBe(false);
		expect(shouldAutoStart({ ...base, storage: store({ [TOUR_TEST_KEY]: '1' }), webdriver: true })).toBe(true);
	});

	it('survives storage that throws (private windows, blocked site data)', () => {
		expect(shouldAutoStart({ ...base, storage: broken })).toBe(true);
		expect(() => markTourSeen(broken)).not.toThrow();
		expect(shouldAutoStart({ ...base, storage: null })).toBe(true);
	});

	it('places the card below, above or beside its target, inside the viewport, or in the middle without one', () => {
		const card = { width: 300, height: 150 };
		const view = { width: 1200, height: 800 };
		expect(placeCard({ top: 10, left: 1100, width: 80, height: 30 }, card, view)).toEqual({ top: 52, left: 884, side: 'below' });
		expect(placeCard({ top: 700, left: 100, width: 80, height: 40 }, card, view)).toEqual({ top: 538, left: 16, side: 'above' });
		expect(placeCard({ top: 100, left: 100, width: 200, height: 650 }, card, view).side).toBe('right');
		expect(placeCard({ top: 100, left: 900, width: 290, height: 650 }, card, view)).toEqual({ top: 100, left: 588, side: 'left' });
		expect(placeCard(null, card, view)).toEqual({ top: 325, left: 450, side: 'center' });
	});
});
