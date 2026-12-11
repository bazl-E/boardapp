import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/svelte-query';
import { closedNotPlanned, repoColumn, type RepoColumn, type RepoIssue, type RepoIssueFilter, type RepoIssuePage, type RepoIssueState, type RepoPermission } from '@boardapp/shared/repoBoard';
import { MOCK, signInUrl } from '#lib/api.js';

/** Repository boards (/gh/owner/repo): helpers for the page. The rules live in shared/src/repoBoard.ts. */

export const boardKey = (owner: string, repo: string) => ['gh', owner.toLowerCase(), repo.toLowerCase()] as const;
export const issueKey = (owner: string, repo: string, n: number) => ['gh-issue', owner.toLowerCase(), repo.toLowerCase(), n] as const;
/** Every loaded list of a repository's issues (open and closed, each filter). */
export const listPrefix = (owner: string, repo: string) => ['gh-list', owner.toLowerCase(), repo.toLowerCase()] as const;
export const listKey = (owner: string, repo: string, state: RepoIssueState, f: RepoIssueFilter) =>
	[...listPrefix(owner, repo), state, f.q ?? '', f.label ?? '', f.assignee ?? ''] as const;

/** The pages of one list, as the infinite query keeps them. */
export type IssuePages = InfiniteData<RepoIssuePage, number>;

/** Change issues in every loaded page of the repository's lists (a move, a new comment). */
export function patchIssues(qc: QueryClient, owner: string, repo: string, fn: (i: RepoIssue) => RepoIssue): void {
	qc.setQueriesData<IssuePages>({ queryKey: listPrefix(owner, repo) }, (d) => (d ? { ...d, pages: d.pages.map((p) => ({ ...p, issues: p.issues.map(fn) })) } : d));
}

/** The lists as they are now, to put back if GitHub refuses a change. */
export function snapshotLists(qc: QueryClient, owner: string, repo: string): [QueryKey, IssuePages | undefined][] {
	return qc.getQueriesData<IssuePages>({ queryKey: listPrefix(owner, repo) });
}
export function restoreLists(qc: QueryClient, snap: [QueryKey, IssuePages | undefined][]): void {
	for (const [k, d] of snap) qc.setQueryData(k, d);
}

/** The open and closed lists as one set of cards. An issue read in both (it moved between reads) keeps its newest copy. */
export function mergePages(...lists: (IssuePages | undefined)[]): RepoIssue[] {
	const by = new Map<number, RepoIssue>();
	for (const l of lists)
		for (const p of l?.pages ?? [])
			for (const i of p.issues) {
				const had = by.get(i.number);
				if (!had || i.updatedAt > had.updatedAt) by.set(i.number, i);
			}
	return [...by.values()];
}

export interface ListCount {
	loaded: number;
	/** All of them on GitHub (null when GitHub's search did not say). */
	total: number | null;
}

/**
 * Loaded and total issues per state for the count line. Changes made here since the read move issues between the
 * totals (closing one makes one fewer open and one more closed), so the line agrees with the board.
 */
export function listCounts(open: IssuePages | undefined, closed: IssuePages | undefined): { open: ListCount; closed: ListCount } {
	const all = mergePages(open, closed);
	const now = new Map(all.map((i) => [i.number, i.state]));
	const left = (l: IssuePages | undefined, from: RepoIssue['state']) => new Set((l?.pages ?? []).flatMap((p) => p.issues).filter((i) => now.get(i.number) !== from).map((i) => i.number)).size;
	const closedHere = left(open, 'OPEN');
	const reopenedHere = left(closed, 'CLOSED');
	const count = (l: IssuePages | undefined, state: RepoIssue['state'], delta: number): ListCount => {
		const loaded = all.filter((i) => i.state === state).length;
		const t = l?.pages[0]?.total;
		return { loaded, total: t == null ? null : Math.max(loaded, t + delta) };
	};
	return { open: count(open, 'OPEN', reopenedHere - closedHere), closed: count(closed, 'CLOSED', closedHere - reopenedHere) };
}

/** Sign in and come back to this page (mock mode signs in locally, on the same page). */
export function repoSignIn(path: string): string {
	return MOCK ? `${path.split('?')[0]}?mock=1&signin=1` : signInUrl(path);
}

/** Write access moves cards (closes, reopens, assigns). */
export const canMove = (p: RepoPermission | undefined) => p === 'write' || p === 'maintain' || p === 'admin';

/** The issue number in the rest of a board path: `issues/12` or `pull/12` (the website forwards both). */
export function issueFromRest(rest: string | undefined): number | null {
	const m = /^(?:issues|pull)\/(\d{1,8})\/?$/.exec(rest ?? '');
	return m ? Number(m[1]) : null;
}

export interface RepoFilter {
	q: string;
	/** A label name, or '' for any. */
	label: string;
	/** A login, '-' for unassigned, or '' for anyone. */
	assignee: string;
	notPlanned: boolean;
}

export const NO_FILTER: RepoFilter = { q: '', label: '', assignee: '', notPlanned: false };

export function filterIssues(issues: RepoIssue[], f: RepoFilter): RepoIssue[] {
	const q = f.q.trim().toLowerCase().replace(/^#/, '');
	return issues.filter(
		(i) =>
			(f.notPlanned || !closedNotPlanned(i)) &&
			(!q || i.title.toLowerCase().includes(q) || String(i.number) === q) &&
			(!f.label || i.labels.some((l) => l.name === f.label)) &&
			(!f.assignee || (f.assignee === '-' ? !i.assignees.length : i.assignees.some((a) => a.login === f.assignee)))
	);
}

/** Cards per column: open ones by last update, done ones by when they were closed (newest first). */
export function columns(issues: RepoIssue[]): Record<RepoColumn, RepoIssue[]> {
	const out: Record<RepoColumn, RepoIssue[]> = { todo: [], inprogress: [], done: [] };
	for (const i of issues) out[repoColumn(i)].push(i);
	const by = (k: (i: RepoIssue) => string) => (a: RepoIssue, b: RepoIssue) => k(b).localeCompare(k(a));
	out.todo.sort(by((i) => i.updatedAt));
	out.inprogress.sort(by((i) => i.updatedAt));
	out.done.sort(by((i) => i.closedAt ?? i.updatedAt));
	return out;
}

export function shortDate(iso: string): string {
	const d = new Date(iso);
	const sameYear = d.getFullYear() === new Date().getFullYear();
	return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}
