import { describe, expect, it } from 'vitest';
import type { RepoIssue } from '@boardapp/shared/repoBoard';
import { canMove, columns, filterIssues, issueFromRest, NO_FILTER } from '../src/lib/repo/board';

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

	it('filters: text or #number, label, assignee or unassigned; not planned hidden unless asked', () => {
		const list = [
			issue(1, { title: 'Fix login', labels: [{ name: 'bug', color: 'ff0000' }] }),
			issue(2, { assignees: [{ login: 'ann' }] }),
			issue(3, { state: 'CLOSED', stateReason: 'NOT_PLANNED' })
		];
		const nums = (f: Partial<typeof NO_FILTER>) => filterIssues(list, { ...NO_FILTER, ...f }).map((i) => i.number);
		expect(nums({})).toEqual([1, 2]);
		expect(nums({ notPlanned: true })).toEqual([1, 2, 3]);
		expect(nums({ q: 'LOGIN' })).toEqual([1]);
		expect(nums({ q: '#2' })).toEqual([2]);
		expect(nums({ label: 'bug' })).toEqual([1]);
		expect(nums({ assignee: 'ann' })).toEqual([2]);
		expect(nums({ assignee: '-' })).toEqual([1]);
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
});
