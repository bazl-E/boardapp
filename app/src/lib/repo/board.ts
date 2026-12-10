import { closedNotPlanned, repoColumn, type RepoColumn, type RepoIssue, type RepoPermission } from '@boardapp/shared/repoBoard';
import { MOCK, signInUrl } from '#lib/api.js';

/** Repository boards (/gh/owner/repo): helpers for the page. The rules live in shared/src/repoBoard.ts. */

export const boardKey = (owner: string, repo: string) => ['gh', owner.toLowerCase(), repo.toLowerCase()] as const;
export const issueKey = (owner: string, repo: string, n: number) => ['gh-issue', owner.toLowerCase(), repo.toLowerCase(), n] as const;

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
