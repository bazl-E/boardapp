import { describe, expect, it } from 'vitest';
import { decodeState, encodeState, statusColors } from '../src/lib/reports/state';

describe('reports URL state', () => {
	it('round-trips filters, operators and odd values', () => {
		const s = { range: 'custom' as const, from: '2026-11-01', to: '2026-11-30', filters: { assignee: { op: '=' as const, values: ['@me', '@none'] }, label: { op: '!=' as const, values: ['a,b', 'x y'] } } };
		const sp = encodeState(s);
		expect(sp.toString()).toContain('not-label=a%2Cb&not-label=x+y');
		expect(decodeState(new URLSearchParams(sp.toString()))).toEqual(s);
	});
	it('defaults give an empty query and bad values fall back', () => {
		expect(encodeState({ range: '30d', filters: {} }).size).toBe(0);
		expect(decodeState(new URLSearchParams('range=nope&from=x&status='))).toEqual({ range: '30d', from: undefined, to: undefined, filters: {} });
	});
	it('one color per status, duplicates get the next free token', () => {
		const c = statusColors([{ id: 'a', color: 'GRAY' }, { id: 'b', color: 'GRAY' }, { id: 'c', color: 'GREEN' }]);
		expect(new Set([c.get('a'), c.get('b'), c.get('c')]).size).toBe(3);
		expect(c.get('c')).toBe('var(--ba-success)');
	});
});
