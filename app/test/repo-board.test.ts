import { describe, expect, it } from 'vitest';
import type { RepoIssue, RepoIssuePage } from '@boardapp/shared/repoBoard';
import {
	bucketsShown,
	bucketTotals,
	canMove,
	columns,
	columnTotal,
	facetCounts,
	withColumns,
	filterIssues,
	issueFromRest,
	listCounts,
	listsFor,
	mergePages,
	NO_FILTER,
	rankPeople,
	recordOrigins,
	repoLanes,
	serverFilterOf,
	type IssuePages,
	type Origins
} from '../src/lib/repo/board';

const issue = (number: number, extra: Partial<RepoIssue> = {}): RepoIssue => ({
	number,
	title: `Issue ${number}`,
	state: 'OPEN',
	stateReason: null,
	assignees: [],
	labels: [],
	milestone: null,
	comments: 0,
	author: null,
	createdAt: '2026-12-01T00:00:00Z',
	updatedAt: `2026-12-0${number}T00:00:00Z`,
	closedAt: null,
	url: '',
	...extra
});

describe('repository board helpers', () => {
	it('reads the issue number from the rest of the path (issues and pull links alike)', () => {
		expect(issueFromRest('issues/12')).toBe(12);
		expect(issueFromRest('pull/7/')).toBe(7);
		for (const r of ['', undefined, 'issues', 'issues/x', 'tree/main', 'issues/12/extra']) expect(issueFromRest(r), String(r)).toBeNull();
	});

	it('write access moves cards; read and triage do not', () => {
		expect(['write', 'maintain', 'admin'].every((p) => canMove(p as never))).toBe(true);
		expect(['none', 'read', 'triage', undefined].some((p) => canMove(p as never))).toBe(false);
	});

	it('filters on the loaded cards: people, labels, milestones and authors (any of each), status; not planned counts as closed unless Status leaves it out', () => {
		const list = [
			issue(1, { title: 'Fix login', labels: [{ name: 'bug', color: 'ff0000' }], milestone: 'v1', author: { login: 'zoe' } }),
			issue(2, { assignees: [{ login: 'ann' }] }),
			issue(3, { state: 'CLOSED', stateReason: 'NOT_PLANNED' }),
			issue(4, { state: 'CLOSED', stateReason: 'COMPLETED', assignees: [{ login: 'Bob' }] })
		];
		const nums = (f: Partial<typeof NO_FILTER>) => filterIssues(list, { ...NO_FILTER, ...f }).map((i) => i.number);
		expect(nums({})).toEqual([1, 2, 3, 4]);
		expect(nums({ statuses: ['notplanned'] })).toEqual([3]);
		expect(nums({ statuses: ['todo', 'done'] })).toEqual([1, 4]);
		expect(nums({ assignees: ['ann', 'bob'] })).toEqual([2, 4]);
		expect(nums({ assignees: ['-'] })).toEqual([1, 3]);
		expect(nums({ labels: ['BUG'] })).toEqual([1]);
		expect(nums({ milestones: ['-'] })).toEqual([2, 3, 4]);
		expect(nums({ authors: ['zoe'], milestones: ['v1'] })).toEqual([1]);
		// Search text is GitHub's: it matches bodies and comments too, so the loaded cards are not checked again.
		expect(nums({ q: 'nothing here' })).toEqual([1, 2, 3, 4]);
	});

	it('what goes to GitHub: search text once typing paused, lists sorted (one cache entry per choice); Status picks the lists read', () => {
		expect(serverFilterOf({ ...NO_FILTER, q: 'typing', labels: ['b', 'a'], statuses: ['done'] }, 'typed')).toEqual({ q: 'typed', labels: ['a', 'b'] });
		expect(serverFilterOf(NO_FILTER, '')).toEqual({});
		expect(listsFor([])).toEqual({ open: true, closed: true });
		expect(listsFor(['inprogress'])).toEqual({ open: true, closed: false });
		expect(listsFor(['notplanned'])).toEqual({ open: false, closed: true });
	});

	it('people by how many cards they have; counts per filter value', () => {
		const list = [issue(1, { assignees: [{ login: 'ann' }, { login: 'bob' }] }), issue(2, { assignees: [{ login: 'bob' }] }), issue(3)];
		expect(rankPeople(list).map((u) => u.login)).toEqual(['bob', 'ann']);
		const c = facetCounts(list);
		expect([c.assignees.get('bob'), c.assignees.get('-'), c.statuses.get('inprogress'), c.statuses.get('todo')]).toEqual([2, 1, 2, 1]);
	});

	it('lanes: first assignee or first label by name; the catch-all lane last', () => {
		const list = [issue(1, { assignees: [{ login: 'zed' }], labels: [{ name: 'ux', color: '' }, { name: 'bug', color: 'f00' }] }), issue(2, { assignees: [{ login: 'amy' }] }), issue(3)];
		expect(repoLanes(list, 'assignee').map((l) => [l.name, l.items.map((i) => i.number)])).toEqual([['amy', [2]], ['zed', [1]], ['Unassigned', [3]]]);
		expect(repoLanes(list, 'label').map((l) => [l.name, l.color])).toEqual([['bug', 'f00'], ['No label', undefined]]);
		expect(repoLanes(list, 'none')).toHaveLength(1);
	});

	it('columns: newest update first; done by when it was closed', () => {
		const c = columns([
			issue(1),
			issue(3),
			issue(2, { assignees: [{ login: 'a' }] }),
			issue(4, { state: 'CLOSED', closedAt: '2026-12-05T00:00:00Z' }),
			issue(5, { state: 'CLOSED', closedAt: '2026-12-09T00:00:00Z' })
		]);
		expect(c.todo.map((i) => i.number)).toEqual([3, 1]);
		expect(c.inprogress.map((i) => i.number)).toEqual([2]);
		expect(c.done.map((i) => i.number)).toEqual([5, 4]);
	});

	const pages = (...ps: Partial<RepoIssuePage>[]): IssuePages => ({
		pages: ps.map((p) => ({ issues: [], total: null, nextPage: null, capped: false, nextBefore: null, buckets: null, ...p })),
		pageParams: ps.map((_, k) => k + 1)
	});

	it('merging pages: one card per issue, the newest copy wins (moved between reads)', () => {
		const open = pages({ issues: [issue(1), issue(2)] }, { issues: [issue(3)] });
		const closed = pages({ issues: [issue(2, { state: 'CLOSED', updatedAt: '2026-12-09T00:00:00Z' })] });
		const all = mergePages(open, closed);
		expect(all.map((i) => i.number).sort()).toEqual([1, 2, 3]);
		expect(all.find((i) => i.number === 2)!.state).toBe('CLOSED');
		expect(mergePages(undefined, undefined)).toEqual([]);
	});

	it("a column's own pages join its list: one card per issue, the list's totals kept", () => {
		const open = pages({ issues: [issue(5), issue(4)], total: 5, buckets: { todo: 3, inprogress: 2 }, nextBefore: '2026-12-04T00:00:00Z' });
		const more = { pages: pages({ issues: [issue(4), issue(1, { assignees: [{ login: 'ann' }] })] }).pages, pageParams: ['2026-12-04T00:00:00Z'] };
		const all = withColumns(open, undefined, more);
		expect(mergePages(all).map((i) => i.number)).toEqual([5, 4, 1]);
		expect(listCounts(all, undefined).open).toEqual({ loaded: 3, total: 5 });
		expect(bucketTotals(all, undefined, mergePages(all), new Map(mergePages(all).map((i) => [i.number, i.assignees.length ? 'inprogress' : 'todo'])))).toMatchObject({ todo: 3, inprogress: 2 });
		expect(withColumns(undefined, more)).toBeUndefined();
		expect(bucketsShown('inprogress', [])).toEqual(['inprogress']);
		expect(bucketsShown('done', [])).toEqual(['done', 'notplanned']);
		expect(bucketsShown('inprogress', ['todo'])).toEqual([]);
		expect(bucketsShown('done', ['notplanned', 'done'])).toEqual(['done', 'notplanned']);
	});

	it('counts: loaded and GitHub totals per state; a change made here moves one between the totals', () => {
		const open = pages({ issues: [issue(1), issue(2)], total: 18593 });
		const closed = pages({ issues: [issue(9, { state: 'CLOSED' })], total: 242374 });
		expect(listCounts(open, closed)).toEqual({ open: { loaded: 2, total: 18593 }, closed: { loaded: 1, total: 242374 } });
		// #2 closed on this page: the open list still holds the copy, now closed.
		const moved = pages({ issues: [issue(1), issue(2, { state: 'CLOSED' })], total: 18593 });
		expect(listCounts(moved, closed)).toEqual({ open: { loaded: 1, total: 18592 }, closed: { loaded: 2, total: 242375 } });
		// No total from GitHub's search: loaded only.
		expect(listCounts(pages({ issues: [issue(1)] }), undefined)).toEqual({ open: { loaded: 1, total: null }, closed: { loaded: 0, total: null } });
	});

	it('column totals: GitHub\'s per column, moved by changes made on the page; Done holds not planned too, unless Status leaves one out', () => {
		const open = pages({ issues: [issue(1), issue(2, { assignees: [{ login: 'ann' }] })], total: 18602, buckets: { todo: 1698, inprogress: 16904 } });
		const closed = pages({ issues: [issue(9, { state: 'CLOSED' })], total: 242377, buckets: { done: 186241, notplanned: 56136 } });
		const origins: Origins = new Map();
		for (const l of [open, closed]) for (const p of l.pages) recordOrigins(origins, p);
		const t0 = bucketTotals(open, closed, mergePages(open, closed), origins);
		expect(t0).toEqual({ todo: 1698, inprogress: 16904, done: 186241, notplanned: 56136 });
		expect(columnTotal('done', t0, [])).toBe(242377);
		expect(columnTotal('done', t0, ['done'])).toBe(186241);
		expect(columnTotal('done', t0, ['done', 'notplanned'])).toBe(242377);
		expect(columnTotal('done', t0, ['notplanned'])).toBe(56136);
		expect(columnTotal('todo', t0, ['done'])).toBe(0);
		// #1 closed here and a new issue opened here: one fewer to do and one more done, then one more to do.
		const moved = mergePages(open, closed).map((i) => (i.number === 1 ? { ...i, state: 'CLOSED' as const } : i));
		const t1 = bucketTotals(open, closed, [...moved, issue(50)], origins);
		expect(t1).toMatchObject({ todo: 1698, done: 186242 });
		// GitHub did not say: no total.
		expect(columnTotal('todo', bucketTotals(pages({ issues: [issue(1)] }), undefined, [issue(1)], origins), [])).toBeNull();
	});
});
