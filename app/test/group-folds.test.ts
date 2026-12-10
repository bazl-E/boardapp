// Polish: list group folds remembered per person, per space and per grouping (list/groupFolds.ts).
import { describe, expect, it } from 'vitest';
import { groupFoldsKey, loadGroupFolds, MAX_FOLDS, saveGroupFolds } from '../src/lib/list/groupFolds';

class Mem {
	m = new Map<string, string>();
	getItem(k: string) {
		return this.m.get(k) ?? null;
	}
	setItem(k: string, v: string) {
		this.m.set(k, v);
	}
	removeItem(k: string) {
		this.m.delete(k);
	}
}

describe('list group folds', () => {
	it('keys by person, space and grouping', () => {
		expect(groupFoldsKey('zoe', 'APP', 'status')).toBe('boardapp:list-folds:zoe:APP:status');
		expect(groupFoldsKey('', 'APP', 'status')).not.toBe(groupFoldsKey('zoe', 'APP', 'status'));
		expect(groupFoldsKey('zoe', 'OPS', 'status')).not.toBe(groupFoldsKey('zoe', 'APP', 'status'));
	});

	it('saves and loads folded groups, and forgets the key when nothing is folded', () => {
		const s = new Mem();
		const k = groupFoldsKey('zoe', 'APP', 'status');
		saveGroupFolds(k, ['st_todo', 'st_done', 'st_todo'], s);
		expect(loadGroupFolds(k, s)).toEqual(['st_todo', 'st_done']);
		saveGroupFolds(k, [], s);
		expect(s.m.has(k)).toBe(false);
		expect(loadGroupFolds(k, s)).toEqual([]);
	});

	it('survives broken or blocked storage and caps the list', () => {
		const s = new Mem();
		s.setItem('k', '{not json');
		expect(loadGroupFolds('k', s)).toEqual([]);
		s.setItem('k', JSON.stringify([1, 'a', null]));
		expect(loadGroupFolds('k', s)).toEqual(['a']);
		const blocked = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			}
		};
		expect(loadGroupFolds('k', blocked)).toEqual([]);
		expect(() => saveGroupFolds('k', ['a'], blocked)).not.toThrow();
		saveGroupFolds('big', Array.from({ length: MAX_FOLDS + 10 }, (_, i) => `g${i}`), s);
		expect(loadGroupFolds('big', s)).toHaveLength(MAX_FOLDS);
	});
});
