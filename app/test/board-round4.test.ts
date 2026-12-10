import { describe, expect, it, vi } from 'vitest';
import type { Item, StatusOption } from '@boardapp/shared';
import type { ItemHistory } from '@boardapp/shared/reports/history';
import { batches, cacheFor, daysInColumn, dotsFor, loadDays, needsRead, STALE_MS } from '../src/lib/board/daysInColumn';
import { cardCoverMode, coverOf, coverQueue, forgetCover, loadCover, MAX_PARALLEL, onCoverForgotten, resetCovers } from '../src/lib/board/covers';

const D = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const at = (daysAgo: number) => new Date(NOW - daysAgo * D).toISOString();
const STATUSES: StatusOption[] = [
	{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ id: 'review', name: 'In Review', color: 'PURPLE', category: 'inprogress' },
	{ id: 'done', name: 'Done', color: 'GREEN', category: 'done' }
];
function item(n: number, p: Partial<Item> = {}): Item {
	return {
		id: `I${n}`, projectItemId: `P${n}`, repo: 'R', repoName: 'o/r', number: n, key: `APP-${n}`, title: `Item ${n}`, type: 'Task',
		statusId: 'review', priorityId: null, sprintId: null, points: null, dueDate: null, assignees: [], labels: [], milestone: null, parentId: null,
		subIssues: { total: 0, completed: 0 }, flagged: false, state: 'OPEN', stateReason: null, position: n, updatedAt: at(1), createdAt: at(20), ...p
	};
}
const hist = (id: string, events: ItemHistory['events']): ItemHistory => ({ id, createdAt: at(20), closedAt: null, events, truncated: false });

describe('days in column', () => {
	const h = hist('I1', [
		{ t: 'status', at: at(10), from: 'To Do', to: 'In Progress' },
		{ t: 'status', at: at(4), from: 'In Progress', to: 'In Review' }
	]);
	it('counts from when the item entered its column', () => {
		expect(daysInColumn(item(1), h, STATUSES, ['review'], NOW)).toBeCloseTo(4);
		// In Progress and In Review share a column: the run started 10 days ago.
		expect(daysInColumn(item(1), h, STATUSES, ['prog', 'review'], NOW)).toBeCloseTo(10);
		// No history: since it was created.
		expect(daysInColumn(item(2, { statusId: 'todo' }), undefined, STATUSES, ['todo'], NOW)).toBeCloseTo(20);
	});
	it('counts working days when the space sets them', () => {
		// 2026-12-10 is a Thursday; four calendar days back is Sunday noon: Mon, Tue, Wed and half of Thursday.
		expect(daysInColumn(item(1), h, STATUSES, ['review'], NOW, { weekdays: [1, 2, 3, 4, 5], nonWorking: [] })).toBeCloseTo(3.5);
	});
	it('dots grow with the days', () => {
		expect([0.5, 1, 2.9, 3, 5, 6, 9.9, 10, 40].map(dotsFor)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
	});
	it('reads only cards that are missing, changed or stale, 50 per request and 4 requests per pass', () => {
		const cache = new Map([
			['I1', { h: hist('I1', []), updatedAt: at(1), at: NOW - 60_000 }],
			['I2', { h: hist('I2', []), updatedAt: at(5), at: NOW - 60_000 }],
			['I3', { h: hist('I3', []), updatedAt: at(1), at: NOW - STALE_MS - 1 }]
		]);
		expect(needsRead([item(1), item(2), item(3), item(4)], cache, NOW)).toEqual(['I2', 'I3', 'I4']);
		const ids = Array.from({ length: 260 }, (_, i) => `I${i}`);
		const b = batches(ids);
		expect(b.map((x) => x.length)).toEqual([50, 50, 50, 50]);
	});
	it('loads once and then serves the session cache', async () => {
		const fetchPage = vi.fn(async (ids: string[]) => ids.filter((id) => id !== 'I9').map((id) => hist(id, [])));
		const items = [item(7), item(8), item(9)];
		await loadDays('sp-test', items, fetchPage, NOW);
		await loadDays('sp-test', items, fetchPage, NOW + 1000);
		expect(fetchPage).toHaveBeenCalledTimes(1);
		expect(fetchPage).toHaveBeenCalledWith(['I7', 'I8', 'I9']);
		// I9 had no history on GitHub: it still gets an entry so it is not asked again.
		expect(cacheFor('sp-test').get('I9')?.h.events).toEqual([]);
		// A changed card is read again on its own.
		await loadDays('sp-test', [item(7, { updatedAt: at(0) }), item(8)], fetchPage, NOW + 2000);
		expect(fetchPage).toHaveBeenLastCalledWith(['I7']);
	});
});

describe('card covers', () => {
	it('the first image attachment is the cover', () => {
		expect(coverOf([{ kind: 'file', url: '/a.pdf', name: 'a.pdf' }, { kind: 'image', url: '/b.png', name: 'b.png' }, { kind: 'image', url: '/c.png', name: 'c.png' }])).toEqual({ url: '/b.png', name: 'b.png' });
		expect(coverOf([{ kind: 'video', url: '/v.mp4', name: 'v.mp4' }])).toBeNull();
	});
	it('reads each item once, at most a few at a time, and treats errors as no cover', async () => {
		resetCovers();
		let release: () => void = () => {};
		const gate = new Promise<void>((r) => (release = r));
		const read = vi.fn(async (iid: string) => {
			await gate;
			if (iid === 'bad') throw new Error('403');
			return [{ kind: 'image' as const, url: `/${iid}.png`, name: `${iid}.png` }];
		});
		const ids = ['a', 'b', 'c', 'd', 'e', 'bad'];
		const all = Promise.all([...ids.map((id) => loadCover(id, read)), loadCover('a', read)]);
		await new Promise((r) => setTimeout(r, 0));
		expect(coverQueue().running).toBe(MAX_PARALLEL);
		release();
		const got = await all;
		expect(got[0]).toEqual({ url: '/a.png', name: 'a.png' });
		expect(got[5]).toBeNull();
		expect(read).toHaveBeenCalledTimes(ids.length);
		await loadCover('a', read);
		expect(read).toHaveBeenCalledTimes(ids.length);
	});
	it('forgetCover drops the cached cover, tells mounted cards, and the next load reads again', async () => {
		resetCovers();
		const read = vi.fn(async (iid: string) => [{ kind: 'image' as const, url: `/${iid}.png`, name: `${iid}.png` }]);
		await loadCover('x', read);
		const heard: string[] = [];
		const off = onCoverForgotten((iid) => heard.push(iid));
		forgetCover('x');
		await loadCover('x', read);
		expect(read).toHaveBeenCalledTimes(2);
		off();
		forgetCover('x');
		expect(heard).toEqual(['x']);
	});
});

describe('picked image covers (from the space settings)', () => {
	it('uses the picked image, falls back to the first image, and a new pick reads again', async () => {
		resetCovers();
		const list = [
			{ kind: 'image' as const, url: '/1.png', name: '1.png', id: 'one.png' },
			{ kind: 'image' as const, url: '/2.png', name: '2.png', id: 'two.png' }
		];
		const read = vi.fn(async () => list);
		expect(await loadCover('p', read, { kind: 'image', id: 'two.png' })).toEqual({ url: '/2.png', name: '2.png' });
		expect(await loadCover('p', read, { kind: 'image', id: 'gone.png' })).toEqual({ url: '/1.png', name: '1.png' });
		expect(await loadCover('p', read, { kind: 'image', id: 'two.png' })).toEqual({ url: '/2.png', name: '2.png' });
		expect(read).toHaveBeenCalledTimes(2);
		// Forgetting the item drops every cached pick of it.
		forgetCover('p');
		await loadCover('p', read, { kind: 'image', id: 'two.png' });
		expect(read).toHaveBeenCalledTimes(3);
	});
});

describe('card cover mode (polish: picked covers show without the automatic option)', () => {
	it('a picked colour shows at once, a picked image loads, none hides, and no pick follows the option', () => {
		expect(cardCoverMode(false, { kind: 'color', color: 'dusk' })).toEqual({ show: 'color', color: 'dusk' });
		expect(cardCoverMode(true, { kind: 'color', color: 'blue' })).toEqual({ show: 'color', color: 'blue' });
		expect(cardCoverMode(false, { kind: 'image', id: 'a.png' })).toEqual({ show: 'load' });
		expect(cardCoverMode(true, { kind: 'none' })).toEqual({ show: 'none' });
		expect(cardCoverMode(false, undefined)).toEqual({ show: 'none' });
		expect(cardCoverMode(true, null)).toEqual({ show: 'load' });
	});
});
