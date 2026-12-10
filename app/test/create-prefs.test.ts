import { beforeEach, describe, expect, it } from 'vitest';
import {
	newItemLinkKind,
	CREATE_HIDDEN_STORE,
	CREATE_VIEW_STORE,
	fieldShown,
	linkCall,
	loadCreateView,
	loadHiddenFields,
	matchSpaces,
	recentSpaces,
	saveCreateView,
	saveHiddenFields
} from '../src/lib/item/createPrefs';

class MemStorage {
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
let mem: MemStorage;
beforeEach(() => {
	mem = new MemStorage();
	(globalThis as { localStorage?: unknown }).localStorage = mem;
});

describe('create view', () => {
	it('defaults to full and remembers the choice', () => {
		expect(loadCreateView()).toBe('full');
		saveCreateView('floating');
		expect(mem.getItem(CREATE_VIEW_STORE)).toBe('floating');
		expect(loadCreateView()).toBe('floating');
	});
	it('ignores unknown values and a storage that throws', () => {
		mem.setItem(CREATE_VIEW_STORE, 'huge');
		expect(loadCreateView()).toBe('full');
		(globalThis as { localStorage?: unknown }).localStorage = {
			getItem() {
				throw new Error('blocked');
			},
			setItem() {
				throw new Error('blocked');
			}
		};
		expect(loadCreateView()).toBe('full');
		expect(() => saveCreateView('compact')).not.toThrow();
		expect(loadHiddenFields()).toEqual([]);
	});
});

describe('hidden fields', () => {
	it('stores known fields once and drops unknown ones', () => {
		saveHiddenFields(['due', 'due', 'labels', 'bogus' as 'due']);
		expect(JSON.parse(mem.getItem(CREATE_HIDDEN_STORE)!)).toEqual(['due', 'labels']);
		expect(loadHiddenFields()).toEqual(['due', 'labels']);
	});
	it('reads garbage as nothing hidden', () => {
		mem.setItem(CREATE_HIDDEN_STORE, '{not json');
		expect(loadHiddenFields()).toEqual([]);
	});
	it('fieldShown: required always, hidden never, compact only the short list until show all', () => {
		const o = { view: 'full' as const, hidden: ['due' as const], showAll: false };
		expect(fieldShown('due', o)).toBe(false);
		expect(fieldShown('labels', o)).toBe(true);
		expect(fieldShown('due', { ...o, showAll: true })).toBe(true);
		expect(fieldShown('parent', { ...o, hidden: ['parent'], required: true })).toBe(true);
		const c = { view: 'compact' as const, hidden: [], showAll: false };
		expect(fieldShown('description', c)).toBe(true);
		expect(fieldShown('assignee', c)).toBe(false);
		expect(fieldShown('assignee', { ...c, showAll: true })).toBe(true);
	});
});

describe('space picker', () => {
	const spaces = [
		{ key: 'APP', name: 'App' },
		{ key: 'OPS', name: 'Ops' },
		{ key: 'WEB', name: 'Website' }
	];
	it('recent spaces follow the recent views, newest first, then the current space', () => {
		expect(recentSpaces(spaces, ['ops', 'OPS', 'GONE', 'web'], 'APP').map((s) => s.key)).toEqual(['OPS', 'WEB', 'APP']);
		expect(recentSpaces(spaces, [], undefined)).toEqual([]);
		expect(recentSpaces(spaces, ['APP', 'OPS', 'WEB'], undefined, 2).map((s) => s.key)).toEqual(['APP', 'OPS']);
	});
	it('matches by name or key', () => {
		expect(matchSpaces(spaces, 'site').map((s) => s.key)).toEqual(['WEB']);
		expect(matchSpaces(spaces, 'op').map((s) => s.key)).toEqual(['OPS']);
		expect(matchSpaces(spaces, ' ').length).toBe(3);
	});
});

describe('linked items on create', () => {
	it('maps each kind to its call', () => {
		expect(linkCall('blockedBy', 'NEW', 'T')).toEqual({ route: 'POST /items/:iid/blocked-by', iid: 'NEW', issueId: 'T' });
		expect(linkCall('blocking', 'NEW', 'T')).toEqual({ route: 'POST /items/:iid/blocked-by', iid: 'T', issueId: 'NEW' });
		expect(linkCall('relates', 'NEW', 'T')).toEqual({ route: 'POST /items/:iid/relates', iid: 'NEW', issueId: 'T' });
		expect(linkCall('causes', 'NEW', 'T')).toEqual({ rel: 'causes' });
	});
});

describe('newItemLinkKind (create a linked item from the link form)', () => {
	it('reads the link from the new item side', () => {
		expect(newItemLinkKind('blockedBy')).toBe('blocking');
		expect(newItemLinkKind('blocking')).toBe('blockedBy');
		expect(newItemLinkKind('relates')).toBe('relates');
		expect(newItemLinkKind('clones')).toBe('is cloned by');
		expect(newItemLinkKind('is caused by')).toBe('causes');
		expect(newItemLinkKind('duplicates')).toBe('is duplicated by');
	});
});
