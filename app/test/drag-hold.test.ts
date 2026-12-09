import { describe, expect, it } from 'vitest';
import { DragHold, indexAtY, mergeById } from '../src/lib/board/dragHold';

type It = { id: string; v: number };
const a = (id: string, v = 0): It => ({ id, v });

describe('DragHold', () => {
	it('returns null when nothing was queued, and when not active', () => {
		const h = new DragHold<It>();
		expect(h.end([a('x')])).toBeNull();
		h.begin();
		expect(h.active).toBe(true);
		expect(h.end([a('x')])).toBeNull();
		expect(h.active).toBe(false);
	});

	it('keeps the latest refetch snapshot', () => {
		const h = new DragHold<It>();
		h.begin();
		h.offerAll([a('x', 1)]);
		h.offerAll([a('x', 2), a('y', 1)]);
		expect(h.end([a('x', 0)])).toEqual([a('x', 2), a('y', 1)]);
	});

	it('merges live hints by item id onto the current list, keeping order', () => {
		const h = new DragHold<It>();
		h.begin();
		h.offerOne(a('y', 5));
		h.offerOne(a('n', 1));
		h.offerOne(a('y', 6));
		h.offerRemoved('z');
		expect(h.end([a('x'), a('y'), a('z')])).toEqual([a('x'), a('y', 6), a('n', 1)]);
	});

	it('applies hints that arrive after a snapshot on top of it, and a later snapshot supersedes earlier hints', () => {
		const h = new DragHold<It>();
		h.begin();
		h.offerOne(a('x', 9));
		h.offerAll([a('x', 1), a('y', 1)]);
		h.offerOne(a('y', 2));
		expect(h.end()).toEqual([a('x', 1), a('y', 2)]);
	});

	it('starts clean on every begin', () => {
		const h = new DragHold<It>();
		h.begin();
		h.offerOne(a('x', 1));
		h.begin(); // a second press during the same hold changes nothing
		expect(h.pending).toBe(true);
		h.end();
		h.begin();
		expect(h.pending).toBe(false);
		expect(h.end([a('x')])).toBeNull();
	});
});

describe('mergeById', () => {
	it('replaces, appends and removes by id', () => {
		expect(mergeById([a('x'), a('y')], new Map([['y', a('y', 1)], ['z', a('z')]]), new Set(['x']))).toEqual([a('y', 1), a('z')]);
	});
});

describe('indexAtY', () => {
	it('places a drop by row centres', () => {
		expect(indexAtY([], 10)).toBe(0);
		expect(indexAtY([20, 60], 10)).toBe(0);
		expect(indexAtY([20, 60], 40)).toBe(1);
		expect(indexAtY([20, 60], 80)).toBe(2);
	});
});
