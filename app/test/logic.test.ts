import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@boardapp/shared';
import { afterItemIdFor, compileMiniQuery, groupByColumn, resolveDropStatus, suggestKey, wipState, KEY_RE } from '../src/lib/board';
import { decodeFilter, encodeFilter, menuFilterCount } from '../src/lib/filterUrl';
import { optimistic, optimisticItem, type CacheLike } from '../src/lib/optimistic';
import { backoffMs } from '../src/lib/live';
import { seedItems, STATUSES, PRIORITIES } from '../src/lib/mock/seed';

describe('drop status resolution', () => {
	const single = { statuses: ['st_test'] };
	const multi = { statuses: ['st_prog', 'st_review'] };
	it('a status zone wins', () => expect(resolveDropStatus(multi, 'st_todo', 'st_review')).toBe('st_review'));
	it('a zone outside the column is ignored', () => expect(resolveDropStatus(multi, 'st_todo', 'st_done')).toBe('st_prog'));
	it('moving into a column sets its first status', () => expect(resolveDropStatus(multi, 'st_todo')).toBe('st_prog'));
	it('re-ranking inside the column keeps the status', () => expect(resolveDropStatus(multi, 'st_review')).toBe('st_review'));
	it('single-status column', () => expect(resolveDropStatus(single, 'st_prog')).toBe('st_test'));
	it('a column with no statuses sets nothing', () => expect(resolveDropStatus({ statuses: [] }, 'st_prog')).toBeNull());
	it('afterItemId is the previous card, or null at the top', () => {
		const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		expect(afterItemIdFor(list, 'a')).toBeNull();
		expect(afterItemIdFor(list, 'c')).toBe('b');
	});
	it('groups items by column in rank order', () => {
		const items = seedItems(0);
		const cols = groupByColumn(items, [{ name: 'A', statuses: ['st_prog', 'st_review'], min: null, max: null }]);
		expect(cols[0]!.every((i) => ['st_prog', 'st_review'].includes(i.statusId!))).toBe(true);
		expect(cols[0]!.map((i) => i.position)).toEqual([...cols[0]!.map((i) => i.position)].sort((a, b) => a - b));
	});
	it('WIP state', () => {
		expect(wipState(5, { min: 1, max: 4 })).toBe('over');
		expect(wipState(0, { min: 1, max: 4 })).toBe('under');
		expect(wipState(2, { min: null, max: null })).toBe('ok');
	});
});

describe('filter URL encoding', () => {
	it('round-trips every facet', () => {
		const f = {
			text: 'sign in',
			assignees: ['me', 'unassigned', 'riya-k'],
			types: ['Bug'],
			labels: ['a,b', 'ux'],
			priorities: ['pr_high', 'none'],
			parents: ['I_1'],
			statuses: ['st_todo'],
			components: ['auth'],
			versions: ['v0.1'],
			sprints: ['none'],
			flagged: false,
			due: ['overdue' as const, 'thisWeek' as const],
			recentlyUpdated: true,
			custom: ['cf1']
		};
		const sp = encodeFilter(f);
		expect(decodeFilter(new URLSearchParams(sp.toString()))).toEqual(f);
	});
	it('keeps unrelated params and drops cleared ones', () => {
		const sp = encodeFilter({ types: ['Bug'] }, new URLSearchParams('item=7&q=old&label=x'));
		expect(sp.get('item')).toBe('7');
		expect(sp.get('q')).toBeNull();
		expect(sp.get('label')).toBeNull();
		expect(sp.toString()).toBe('item=7&type=Bug');
	});
	it('ignores unknown due values and counts menu facets', () => {
		const f = decodeFilter(new URLSearchParams('due=overdue,bogus&flag=1&type=Bug&a=me'));
		expect(f.due).toEqual(['overdue']);
		expect(menuFilterCount(f)).toBe(3);
	});
});

describe('optimistic updates', () => {
	function cache(initial: unknown) {
		let v = initial;
		const c: CacheLike = {
			getQueryData: <T>() => v as T,
			setQueryData: <T>(_k: readonly unknown[], u: T | ((o: T | undefined) => T | undefined)) => {
				v = typeof u === 'function' ? (u as (o: T | undefined) => T)(v as T) : u;
			}
		};
		return { c, get: () => v };
	}
	it('applies at once and keeps the change on success', async () => {
		const { c, get } = cache([1, 2]);
		let during: unknown;
		const r = await optimistic<number[], string>(c, ['k'], (o) => [...o, 3], async () => {
			during = get();
			return 'ok';
		});
		expect(during).toEqual([1, 2, 3]);
		expect(get()).toEqual([1, 2, 3]);
		expect(r).toBe('ok');
	});
	it('rolls back and reports the error on failure', async () => {
		const { c, get } = cache([1, 2]);
		const onError = vi.fn();
		const r = await optimistic<number[], string>(c, ['k'], (o) => [...o, 3], async () => Promise.reject(new Error('nope')), { onError });
		expect(get()).toEqual([1, 2]);
		expect(r).toBeUndefined();
		expect(onError).toHaveBeenCalledOnce();
	});
	it('rolls back only the failed item, keeping other changes made meanwhile (REV-15)', async () => {
		type It = { id: string; status: string; title: string };
		const { c, get } = cache([
			{ id: 'A', status: 'todo', title: 'a' },
			{ id: 'B', status: 'todo', title: 'b' }
		] as It[]);
		let fail!: (e: Error) => void;
		const pending = optimisticItem<It, void>(c, ['k'], 'A', (x) => ({ ...x, status: 'doing' }), () => new Promise((_, rej) => (fail = rej)));
		// Meanwhile: card B moves (succeeds), and a refetch changes A's title.
		await optimisticItem<It, void>(c, ['k'], 'B', (x) => ({ ...x, status: 'done' }), async () => {});
		c.setQueryData<It[]>(['k'], (o) => o!.map((x) => (x.id === 'A' ? { ...x, title: 'A from GitHub' } : x)));
		await Promise.resolve();
		fail(new Error('nope'));
		await pending;
		expect(get()).toEqual([
			{ id: 'A', status: 'todo', title: 'A from GitHub' },
			{ id: 'B', status: 'done', title: 'b' }
		]);
	});
	it('does not undo a later change to the same field', async () => {
		type It = { id: string; status: string };
		const { c, get } = cache([{ id: 'A', status: 'todo' }] as It[]);
		let fail!: (e: Error) => void;
		const first = optimisticItem<It, void>(c, ['k'], 'A', (x) => ({ ...x, status: 'doing' }), () => new Promise((_, rej) => (fail = rej)));
		await optimisticItem<It, void>(c, ['k'], 'A', (x) => ({ ...x, status: 'done' }), async () => {});
		await Promise.resolve();
		fail(new Error('nope'));
		await first;
		expect(get()).toEqual([{ id: 'A', status: 'done' }]);
	});
});

describe('misc', () => {
	it('suggests valid keys', () => {
		for (const n of ['Mobile app', 'payments', 'A', '42 things to do', 'X']) expect(suggestKey(n)).toMatch(KEY_RE);
		expect(suggestKey('Mobile app')).toBe('MA');
	});
	it('custom filter queries', () => {
		const items = seedItems(0) as Item[];
		const bugs = items.filter(compileMiniQuery('type = Bug', { statuses: STATUSES, priorities: PRIORITIES }));
		expect(bugs.every((i) => i.type === 'Bug')).toBe(true);
		const hi = items.filter(compileMiniQuery('priority in (Highest, High) AND type != Epic', { statuses: STATUSES, priorities: PRIORITIES }));
		expect(hi.length).toBeGreaterThan(0);
		expect(hi.every((i) => ['pr_highest', 'pr_high'].includes(i.priorityId!) && i.type !== 'Epic')).toBe(true);
	});
	it('reconnect backoff grows and caps', () => {
		expect(backoffMs(0, () => 0.5)).toBe(1000);
		expect(backoffMs(3, () => 0.5)).toBe(8000);
		expect(backoffMs(20, () => 0.5)).toBe(30000);
	});
});
