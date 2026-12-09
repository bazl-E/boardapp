import { describe, expect, it } from 'vitest';
import { stepList } from '../src/lib/board/keys';

const a = { id: 'a' };
const b = { id: 'b' };
const c = { id: 'c' };

describe('n and p (32)', () => {
	it('jumps to the first item of the next or previous non-empty list', () => {
		const lists = [[a], [], [b, c]];
		expect(stepList(lists, 'a', 1)).toBe(b);
		expect(stepList(lists, 'c', -1)).toBe(a);
		expect(stepList(lists, 'c', 1)).toBeNull();
		expect(stepList(lists, 'a', -1)).toBeNull();
	});
	it('starts at the first list for n and the last for p when nothing is selected', () => {
		expect(stepList([[], [a], [b]], undefined, 1)).toBe(a);
		expect(stepList([[a], [b], []], undefined, -1)).toBe(b);
	});
});
