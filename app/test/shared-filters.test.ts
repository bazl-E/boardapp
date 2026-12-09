import { describe, expect, it } from 'vitest';
import { addShared, copyName, removeShared, shareable } from '../src/lib/filters/shared';

describe('copy and shared filters (78)', () => {
	it('picks a unique copy name', () => {
		expect(copyName('Bugs', ['Bugs'])).toBe('Copy of Bugs');
		expect(copyName('Bugs', ['Bugs', 'copy of bugs', 'Copy of Bugs (2)'])).toBe('Copy of Bugs (3)');
	});
	it('adds, replaces by name and removes shared filters', () => {
		let list = addShared([], { name: 'Hot', query: 'priority = High' }, 'ann', 'a');
		expect(list).toEqual([{ id: 'a', name: 'Hot', query: 'priority = High', owner: 'ann' }]);
		list = addShared(list, { name: 'hot', query: 'priority = Highest' }, undefined, 'b');
		expect(list).toEqual([{ id: 'b', name: 'hot', query: 'priority = Highest' }]);
		expect(removeShared(list, 'b')).toEqual([]);
	});
	it('shares search filters only', () => {
		expect(shareable('type = Bug')).toBe(true);
		expect(shareable('?a=me')).toBe(false);
	});
});
