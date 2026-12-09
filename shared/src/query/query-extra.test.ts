import { describe, expect, it } from 'vitest';
import type { Item } from '../domain';
import { calendarOffset } from './evaluate';
import { complete, compileQuery, parse, resolveDate, runQuery, toGitHubSearch, type QueryContext, type ValueNode } from './index';

const NOW = new Date('2026-12-09T12:00:00Z'); // Wednesday

let n = 0;
const mk = (p: Partial<Item> & Record<string, unknown>): Item =>
	({
		id: `I${++n}`,
		projectItemId: `PI${n}`,
		repo: 'R1',
		repoName: 'o/web',
		number: n,
		key: `APP-${n}`,
		title: `Item ${n}`,
		type: 'Task',
		statusId: null,
		priorityId: null,
		sprintId: null,
		points: null,
		dueDate: null,
		assignees: [],
		labels: [],
		milestone: null,
		parentId: null,
		subIssues: { total: 0, completed: 0 },
		flagged: false,
		state: 'OPEN',
		stateReason: null,
		position: 100 - n,
		updatedAt: '2026-12-01T00:00:00Z',
		...p
	}) as Item;

/** Resolve a function call written as query text, e.g. `startOfMonth(-1)`. */
function fn(src: string): string {
	const ast = parse(`created >= ${src}`);
	const value = (ast.where as { value: ValueNode }).value;
	return new Date(resolveDate(value, NOW).ms).toISOString();
}

describe('month and year date functions', () => {
	it('start and end of this month and year', () => {
		expect(fn('startOfMonth()')).toBe('2026-12-01T00:00:00.000Z');
		expect(fn('endOfMonth()')).toBe('2026-12-31T23:59:59.999Z');
		expect(fn('startOfYear()')).toBe('2026-01-01T00:00:00.000Z');
		expect(fn('endOfYear()')).toBe('2026-12-31T23:59:59.999Z');
	});

	it('offsets: plain numbers are months or years, with units too', () => {
		expect(fn('startOfMonth(-1)')).toBe('2026-11-01T00:00:00.000Z');
		expect(fn('endOfMonth(-1)')).toBe('2026-11-30T23:59:59.999Z');
		expect(fn('startOfMonth(1)')).toBe('2027-01-01T00:00:00.000Z');
		expect(fn('endOfMonth(2)')).toBe('2027-02-28T23:59:59.999Z');
		expect(fn('startOfMonth(-12)')).toBe('2025-12-01T00:00:00.000Z');
		expect(fn('startOfYear(-1)')).toBe('2025-01-01T00:00:00.000Z');
		expect(fn('endOfYear(1)')).toBe('2027-12-31T23:59:59.999Z');
		expect(fn('startOfYear(6M)')).toBe('2026-07-01T00:00:00.000Z');
		expect(fn('startOfMonth(1y)')).toBe('2027-12-01T00:00:00.000Z');
		expect(fn('startOfMonth(2d)')).toBe('2026-12-03T00:00:00.000Z');
	});

	it('existing day and week functions still resolve', () => {
		expect(fn('endOfDay()')).toBe('2026-12-09T23:59:59.999Z');
		expect(fn('endOfDay(-1d)')).toBe('2026-12-08T23:59:59.999Z');
		expect(fn('endOfWeek()')).toBe('2026-12-13T23:59:59.999Z');
		expect(fn('endOfWeek(-1w)')).toBe('2026-12-06T23:59:59.999Z');
	});

	it('calendarOffset: capital M is months, m is minutes', () => {
		expect(calendarOffset('-1', 'M')).toEqual({ months: -1, ms: 0 });
		expect(calendarOffset('2M', 'y')).toEqual({ months: 2, ms: 0 });
		expect(calendarOffset('-1y', 'M')).toEqual({ months: -12, ms: 0 });
		expect(calendarOffset('5m', 'M')).toEqual({ months: 0, ms: 300000 });
		expect(calendarOffset('soon', 'M')).toBeNull();
	});

	it('filters items by month', () => {
		const items = [
			mk({ title: 'Nov', createdAt: '2026-11-15T10:00:00Z' }),
			mk({ title: 'Dec', createdAt: '2026-12-02T10:00:00Z' }),
			mk({ title: 'Last year', createdAt: '2025-06-01T10:00:00Z' })
		];
		const t = (q: string) => runQuery(items, q, { now: NOW }).map((i) => i.title);
		expect(t('created >= startOfMonth()')).toEqual(['Dec']);
		expect(t('created >= startOfMonth(-1) AND created <= endOfMonth(-1)')).toEqual(['Nov']);
		expect(t('created < startOfYear()')).toEqual(['Last year']);
		expect(t('created >= startOfYear(-1) AND created <= endOfYear(-1)')).toEqual(['Last year']);
	});

	it('bad offsets give a clear error', () => {
		const r = compileQuery('created >= startOfMonth(soon)', { now: NOW });
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.error.message).toContain('-1, +2M or -1y');
	});

	it('autocomplete offers the new functions for date fields only', () => {
		const labels = complete('created >= ', 11).map((s) => s.label);
		for (const f of ['startOfMonth()', 'endOfMonth()', 'startOfYear()', 'endOfYear()', 'endOfDay()', 'endOfWeek()'])
			expect(labels).toContain(f);
		expect(complete('assignee = ', 11).map((s) => s.label)).not.toContain('startOfMonth()');
	});
});

describe('creator, resolved, watcher, description and comment', () => {
	const open = mk({ title: 'Open', author: { login: 'bob' }, watching: true, createdAt: '2026-12-01T00:00:00Z' });
	const closedNov = mk({
		title: 'Closed in Nov',
		state: 'CLOSED',
		stateReason: 'COMPLETED',
		closedAt: '2026-11-20T09:00:00Z',
		updatedAt: '2026-12-05T00:00:00Z',
		author: { login: 'ann' }
	});
	const closedNoDate = mk({ title: 'Closed today', state: 'CLOSED', updatedAt: '2026-12-09T08:00:00Z' });
	const items = [open, closedNov, closedNoDate];
	const ctx: QueryContext = {
		me: 'bob',
		now: NOW,
		descriptions: (it) => (it.id === open.id ? 'Steps to reproduce: tap login' : ''),
		comments: (it) => (it.id === closedNov.id ? 'Fixed in the last release\nThanks!' : '')
	};
	const t = (q: string, c: QueryContext = ctx) => runQuery(items, q, c).map((i) => i.title);

	it('creator is an alias of reporter', () => {
		expect(t('creator = currentUser()')).toEqual(['Open']);
		expect(t('creator = ann')).toEqual(['Closed in Nov']);
		expect(t('creator IS EMPTY')).toEqual(['Closed today']);
	});

	it('resolved uses closedAt, or the last update for closed rows without it', () => {
		expect(t('resolved IS EMPTY')).toEqual(['Open']);
		expect(t('resolved >= startOfMonth()')).toEqual(['Closed today']);
		expect(t('resolved >= startOfMonth(-1) AND resolved <= endOfMonth(-1)')).toEqual(['Closed in Nov']);
		expect(t('resolved = 2026-11-20')).toEqual(['Closed in Nov']);
		expect(runQuery(items, 'resolved IS NOT EMPTY ORDER BY resolved DESC', ctx).map((i) => i.title)).toEqual([
			'Closed today',
			'Closed in Nov'
		]);
	});

	it('watcher = currentUser() works from the watching flag or a watchers lookup', () => {
		expect(t('watcher = currentUser()')).toEqual(['Open']);
		expect(t('watcher = currentUser()', { ...ctx, watchers: (id) => (id === closedNov.id ? ['Bob'] : []) })).toEqual([
			'Closed in Nov'
		]);
	});

	it('description ~ and comment ~ search their own text only', () => {
		expect(t('description ~ "tap login"')).toEqual(['Open']);
		expect(t('description ~ release')).toEqual([]);
		expect(t('comment ~ release')).toEqual(['Closed in Nov']);
		expect(t('comment !~ release')).toEqual(['Open', 'Closed today']);
		expect(t('comment ~ release', { now: NOW })).toEqual([]);
		const r = compileQuery('comment = x', ctx);
		expect(r.ok).toBe(false);
	});

	it('maps to GitHub search qualifiers', () => {
		expect(toGitHubSearch(parse('description ~ crash AND comment ~ "next build"')).q).toContain('crash in:body "next build" in:comments');
		expect(toGitHubSearch(parse('resolved >= 2026-11-01'), { now: NOW }).q).toContain('closed:>=2026-11-01');
		expect(toGitHubSearch(parse('creator = currentUser()')).q).toContain('author:@me');
	});
});
