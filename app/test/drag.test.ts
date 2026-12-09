import { describe, expect, it } from 'vitest';
import { addPin, allowedStatuses, dragTargets, applyPins, columnAllowed, PIN_MS, zoneIndexAt, zonesFor } from '../src/lib/board/drag';
import { decodeFilter, encodeFilter, menuFilterCount } from '../src/lib/filterUrl';

const two = { statuses: ['st_prog', 'st_review'] };
const one = { statuses: ['st_todo'] };

describe('status zones', () => {
	it('only columns with two or more statuses get zones', () => {
		expect(zonesFor(one, 'st_prog', false, null)).toEqual([]);
		expect(zonesFor(two, 'st_todo', false, null)).toEqual(['st_prog', 'st_review']);
	});
	it("the card's own column has no zone for its current status", () => {
		expect(zonesFor(two, 'st_prog', true, null)).toEqual([null, 'st_review']);
		expect(zonesFor(two, 'st_review', true, null)).toEqual(['st_prog', null]);
	});
	it('a restricted workflow leaves out statuses it does not allow', () => {
		const allowed = allowedStatuses({ mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: [] }, 'st_todo');
		expect(zonesFor(two, 'st_todo', false, allowed)).toEqual(['st_prog']);
		expect(columnAllowed({ statuses: ['st_done'] }, allowed)).toBe(false);
		expect(columnAllowed(two, allowed)).toBe(true);
		expect(allowedStatuses({ mode: 'free', transitions: [], global: [] }, 'st_todo')).toBeNull();
	});
	it('zones split the height evenly', () => {
		expect(zoneIndexAt(2, 100, 200, 99)).toBe(-1);
		expect(zoneIndexAt(2, 100, 200, 150)).toBe(0);
		expect(zoneIndexAt(2, 100, 200, 250)).toBe(1);
		expect(zoneIndexAt(2, 100, 200, 300)).toBe(-1);
	});
});

describe('drop pins', () => {
	const A = { id: 'a' };
	const B = { id: 'b' };
	const C = { id: 'c' };
	it('keeps a dropped card after its neighbour while the stale order says otherwise', () => {
		const pins = addPin([], { id: 'a', box: 'x', afterId: 'b' }, 1000);
		expect(applyPins({ x: [A, B, C] }, pins, 1000).x!.map((i) => i.id)).toEqual(['b', 'a', 'c']);
		expect(applyPins({ x: [B, C, A] }, addPin([], { id: 'a', box: 'x', afterId: null }, 1000), 1000).x!.map((i) => i.id)).toEqual(['a', 'b', 'c']);
	});
	it('lets the data win when the item left the container or the pin ran out', () => {
		const pins = addPin([], { id: 'a', box: 'x', afterId: 'b' }, 1000);
		const lists = { x: [B, C], y: [A] };
		expect(applyPins(lists, pins, 1000)).toBe(lists);
		expect(applyPins({ x: [A, B] }, pins, 1000 + PIN_MS + 1).x!.map((i) => i.id)).toEqual(['a', 'b']);
	});
	it('a newer drop of the same card replaces the older pin', () => {
		const p = addPin(addPin([], { id: 'a', box: 'x', afterId: 'b' }, 1000), { id: 'a', box: 'x', afterId: 'c' }, 1001);
		expect(p).toHaveLength(1);
		expect(p[0]!.afterId).toBe('c');
	});
});

describe('URL encoding of the new filters', () => {
	it('round-trips reporter, dates, resolution, watching and points', () => {
		const f = { reporters: ['me', 'riya-k'], created: 'last7', updated: '2026-12-01..2026-12-05', resolutions: ['done' as const, 'unresolved' as const], watching: true, points: '2..5' };
		const sp = encodeFilter(f);
		expect(sp.get('rep')).toBe('me,riya-k');
		expect(decodeFilter(new URLSearchParams(sp.toString()))).toEqual(f);
		expect(menuFilterCount(f)).toBe(6);
	});
	it('drops values it does not know', () => {
		expect(decodeFilter(new URLSearchParams('created=yesterday&pts=lots&res=done,maybe&watch=0'))).toEqual({ resolutions: ['done'] });
	});
});

describe('dragTargets (10)', () => {
	const workflow = {
		mode: 'restricted' as const,
		transitions: [{ from: 'st_todo', to: 'st_prog' }],
		global: ['st_done'],
		byType: { Bug: { mode: 'restricted' as const, transitions: [{ from: 'st_todo', to: 'st_test' }], global: [] } }
	};
	it('uses the space workflow, or the work type one', () => {
		expect([...dragTargets({ workflow }, { type: 'Task', statusId: 'st_todo' })!].sort()).toEqual(['st_done', 'st_prog', 'st_todo']);
		expect([...dragTargets({ workflow }, { type: 'Bug', statusId: 'st_todo' })!].sort()).toEqual(['st_test', 'st_todo']);
		expect(dragTargets({ workflow: { mode: 'free', transitions: [], global: [] } }, { type: 'Task', statusId: 'st_todo' })).toBeNull();
		expect(dragTargets({ workflow }, { type: 'Task', statusId: null })).toBeNull();
	});
});
