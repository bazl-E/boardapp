import { afterEach, describe, expect, it, vi } from 'vitest';
import { INPUT_WINDOW_MS, MOTION_MS, forgetInput, inkBox, motionMs, noteInput, pickDuration } from '../src/lib/ui/motion';

describe('pickDuration', () => {
	it('is instant with reduced motion, gated or not', () => {
		expect(pickDuration(180, { reduced: true, gated: false, sinceInput: 0 })).toBe(0);
		expect(pickDuration(180, { reduced: true, gated: true, sinceInput: 10 })).toBe(0);
	});
	it('animates ungated motion (toasts, the bulk bar) whenever motion is allowed', () => {
		expect(pickDuration(180, { reduced: false, gated: false, sinceInput: Number.POSITIVE_INFINITY })).toBe(180);
	});
	it('animates gated motion only right after the person\'s own input', () => {
		expect(pickDuration(180, { reduced: false, gated: true, sinceInput: 0 })).toBe(180);
		expect(pickDuration(180, { reduced: false, gated: true, sinceInput: INPUT_WINDOW_MS })).toBe(180);
		expect(pickDuration(180, { reduced: false, gated: true, sinceInput: INPUT_WINDOW_MS + 1 })).toBe(0);
		// no input yet (page load, initial data load)
		expect(pickDuration(180, { reduced: false, gated: true, sinceInput: Number.POSITIVE_INFINITY })).toBe(0);
		expect(pickDuration(180, { reduced: false, gated: true, sinceInput: Number.NaN })).toBe(0);
	});
	it('never returns a negative or zero-length animation', () => {
		expect(pickDuration(0, { reduced: false, gated: false, sinceInput: 0 })).toBe(0);
		expect(pickDuration(-5, { reduced: false, gated: false, sinceInput: 0 })).toBe(0);
	});
});

describe('motionMs', () => {
	afterEach(() => {
		forgetInput();
		vi.unstubAllGlobals();
	});
	it('follows noteInput and forgetInput', () => {
		forgetInput();
		expect(motionMs(MOTION_MS.base)).toBe(0);
		expect(motionMs(MOTION_MS.base, false)).toBe(MOTION_MS.base);
		noteInput();
		expect(motionMs(MOTION_MS.base)).toBe(MOTION_MS.base);
		forgetInput();
		expect(motionMs(MOTION_MS.base)).toBe(0);
	});
	it('is instant when the system asks for reduced motion', () => {
		vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
		noteInput();
		expect(motionMs(MOTION_MS.base)).toBe(0);
		expect(motionMs(MOTION_MS.base, false)).toBe(0);
	});
	it('keeps the token durations', () => {
		expect(MOTION_MS).toEqual({ fast: 120, base: 180, slow: 260 });
	});
});

describe('inkBox', () => {
	it('places the ink under the current tab, relative to the tab list', () => {
		const list = { left: 100, top: 50, clientTop: 0, clientLeft: 0, scrollLeft: 0 };
		expect(inkBox(list, { left: 180, width: 64, bottom: 90 })).toEqual({ x: 80, y: 38, w: 64 });
	});
	it('accounts for a scrolled tab list and its border', () => {
		const list = { left: 100, top: 50, clientTop: 1, clientLeft: 1, scrollLeft: 40 };
		expect(inkBox(list, { left: 180, width: 64, bottom: 90 }, 2)).toEqual({ x: 119, y: 37, w: 64 });
	});
});
