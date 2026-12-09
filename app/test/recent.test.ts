import { beforeEach, describe, expect, it } from 'vitest';
import { RECENT_MAX, clearRecentViews, keyFromRoute, keysQuery, recentViews, recordRecentView } from '../src/lib/foryou/recent';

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

beforeEach(() => {
	(globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
});

describe('recently viewed', () => {
	it('records newest first, moves repeats to the top and keeps a known title', () => {
		recordRecentView({ key: 'APP-1', title: 'First' });
		recordRecentView({ key: 'APP-2' });
		recordRecentView({ key: 'app-1' });
		const list = recentViews();
		expect(list.map((x) => x.key)).toEqual(['app-1', 'APP-2']);
		expect(list[0]!.title).toBe('First');
		expect(list[1]!.href).toBe('/browse/APP-2');
		expect(list[1]!.spaceKey).toBe('APP');
	});

	it(`keeps only the last ${RECENT_MAX}`, () => {
		for (let i = 1; i <= RECENT_MAX + 5; i++) recordRecentView({ key: `APP-${i}` });
		const list = recentViews();
		expect(list).toHaveLength(RECENT_MAX);
		expect(list[0]!.key).toBe(`APP-${RECENT_MAX + 5}`);
	});

	it('survives broken storage and clears', () => {
		localStorage.setItem('boardapp:recent-items', '{not json');
		expect(recentViews()).toEqual([]);
		recordRecentView({ key: 'APP-3' });
		clearRecentViews();
		expect(recentViews()).toEqual([]);
	});

	it('builds keys from routes and a search query from keys', () => {
		expect(keyFromRoute('app', '4')).toBe('APP-4');
		expect(keyFromRoute('APP', 'web-4')).toBe('APP-web-4');
		expect(keyFromRoute('APP', 'new')).toBeNull();
		expect(keysQuery(['APP-1', 'APP-web-2', 'bad"key'])).toBe('key IN ("APP-1", "APP-web-2")');
		expect(keysQuery([])).toBeNull();
	});
});
