import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/svelte-query';
import type { User } from '@boardapp/shared';
import {
	bucketOf,
	closedNotPlanned,
	repoColumn,
	type RepoBucket,
	type RepoColumn,
	type RepoIssue,
	type RepoIssueFilter,
	type RepoIssuePage,
	type RepoIssueState,
	type RepoPermission
} from '@boardapp/shared/repoBoard';
import { MOCK, signInUrl } from '#lib/api.js';

/** Repository boards (/gh/owner/repo): helpers for the page. The rules live in shared/src/repoBoard.ts. */

export const boardKey = (owner: string, repo: string) => ['gh', owner.toLowerCase(), repo.toLowerCase()] as const;
export const issueKey = (owner: string, repo: string, n: number) => ['gh-issue', owner.toLowerCase(), repo.toLowerCase(), n] as const;
/** Every loaded list of a repository's issues (open and closed, each filter). */
export const listPrefix = (owner: string, repo: string) => ['gh-list', owner.toLowerCase(), repo.toLowerCase()] as const;
export const listKey = (owner: string, repo: string, state: RepoIssueState, f: RepoIssueFilter) =>
	[...listPrefix(owner, repo), state, f.q ?? '', ...[f.assignees, f.labels, f.milestones, f.authors].map((l) => (l ?? []).join('\n'))] as const;

/** What a column's Load more has read, next to the list its first cards came from (`list` is that list's key). */
export const columnKey = (list: ReturnType<typeof listKey>, c: RepoColumn, bucket: RepoBucket | null) => [...list, 'column', c, bucket ?? 'all'] as const;

/** The pages of one list, as the infinite query keeps them (`P`: a page number, or for a column the time it starts at). */
export type IssuePages<P = number> = InfiniteData<RepoIssuePage, P>;
type AnyPages = IssuePages<number> | IssuePages<string>;

/** A list with the pages its columns loaded on their own. The list's first page stays first: it holds the totals. */
export function withColumns(list: IssuePages | undefined, ...cols: (IssuePages<string> | undefined)[]): IssuePages | undefined {
	return list && { ...list, pages: [...list.pages, ...cols.flatMap((c) => c?.pages ?? [])] };
}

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
export function mergePages(...lists: (AnyPages | undefined)[]): RepoIssue[] {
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

/** Each loaded issue's column as GitHub last said (set when a page arrives): moves made here differ from it. */
export type Origins = Map<number, RepoBucket>;
export function recordOrigins(origins: Origins, page: RepoIssuePage): void {
	for (const i of page.issues) origins.set(i.number, bucketOf(i));
}

/*
 * Kept for the life of the tab, like the query cache that holds the pages: the board page can be mounted again (the
 * signed-in shell replacing the visitor's, say) and show cached pages without reading them again, and its own state
 * would forget what GitHub said.
 */
const ORIGINS = new Map<string, Origins>();
/** What GitHub last said about each loaded issue of one repository. */
export function originsOf(owner: string, repo: string): Origins {
	const k = `${owner}/${repo}`.toLowerCase();
	let m = ORIGINS.get(k);
	if (!m) ORIGINS.set(k, (m = new Map()));
	return m;
}
/** Per list (its query key): how many loaded cards had left it, closed or reopened here, when its last page was read. */
export const leftAt = new Map<string, number>();

/**
 * GitHub's total per column for the headers: the first pages' totals, moved by the changes made on this page since
 * (a card now in another column than GitHub said moves one; an issue opened here adds one). Null where GitHub did
 * not say.
 */
export function bucketTotals(open: IssuePages | undefined, closed: IssuePages | undefined, issues: RepoIssue[], origins: Origins): Record<RepoBucket, number | null> {
	const o = open?.pages[0]?.buckets;
	const c = closed?.pages[0]?.buckets;
	const t: Record<RepoBucket, number | null> = { todo: o?.todo ?? null, inprogress: o?.inprogress ?? null, done: c?.done ?? null, notplanned: c?.notplanned ?? null };
	for (const i of issues) {
		const now = bucketOf(i);
		const was = origins.get(i.number);
		if (was === now) continue;
		if (was !== undefined && t[was] != null) t[was] = Math.max(0, t[was]! - 1);
		if (t[now] != null) t[now]! += 1;
	}
	return t;
}

/** The buckets a column shows under the Status filter: Done holds the done issues and, when shown, those closed as not planned. */
export function bucketsShown(c: RepoColumn, statuses: RepoBucket[]): RepoBucket[] {
	return ((c === 'done' ? ['done', 'notplanned'] : [c]) as RepoBucket[]).filter((b) => (statuses.length ? statuses.includes(b) : b !== 'notplanned'));
}

/** A column's total under the Status filter. */
export function columnTotal(c: RepoColumn, t: Record<RepoBucket, number | null>, statuses: RepoBucket[]): number | null {
	let sum = 0;
	for (const b of bucketsShown(c, statuses)) {
		const n = t[b];
		if (n == null) return null;
		sum += n;
	}
	return sum;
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

/** Where a card counts for the Status filter: its column, or closed as not planned (hidden unless asked for). */
export { bucketOf, type RepoBucket };
export const BUCKETS: { id: RepoBucket; name: string }[] = [
	{ id: 'todo', name: 'To do' },
	{ id: 'inprogress', name: 'In progress' },
	{ id: 'done', name: 'Done' },
	{ id: 'notplanned', name: 'Closed as not planned' }
];

/** The board's filters. Values in one list are OR'ed, the lists AND'ed; '-' is "nobody" (assignees) or "none" (milestones). */
export interface RepoFilter {
	/** Search text (sent to GitHub's search a moment after typing stops). */
	q: string;
	assignees: string[];
	labels: string[];
	milestones: string[];
	authors: string[];
	/** Empty: every column, without issues closed as not planned. */
	statuses: RepoBucket[];
}

export const NO_FILTER: RepoFilter = { q: '', assignees: [], labels: [], milestones: [], authors: [], statuses: [] };

export const toggleIn = <T>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Values chosen in the filters other than the search text (the Filter button's count). */
export const filterCount = (f: RepoFilter) => f.assignees.length + f.labels.length + f.milestones.length + f.authors.length + f.statuses.length;

/**
 * The filters again on the loaded cards (GitHub already applied them, except Status): a change made on this page,
 * such as unassigning someone, takes the card out of a filtered view at once. Search text stays GitHub's (it also
 * matches bodies and comments).
 */
export function filterIssues(issues: RepoIssue[], f: RepoFilter): RepoIssue[] {
	const lc = (s: string) => s.toLowerCase();
	const people = f.assignees.map(lc);
	const labels = f.labels.map(lc);
	const miles = f.milestones.map(lc);
	const authors = f.authors.map(lc);
	return issues.filter(
		(i) =>
			(f.statuses.length ? f.statuses.includes(bucketOf(i)) : !closedNotPlanned(i)) &&
			(!people.length || (people.includes('-') && !i.assignees.length) || i.assignees.some((a) => people.includes(lc(a.login)))) &&
			(!labels.length || i.labels.some((l) => labels.includes(lc(l.name)))) &&
			(!miles.length || (miles.includes('-') && !i.milestone) || (!!i.milestone && miles.includes(lc(i.milestone)))) &&
			(!authors.length || (!!i.author && authors.includes(lc(i.author.login))))
	);
}

/** The part of the filters GitHub's search runs (`q` is the search text once typing has paused). */
export function serverFilterOf(f: RepoFilter, q: string): RepoIssueFilter {
	return {
		...(q ? { q } : {}),
		...(f.assignees.length ? { assignees: [...f.assignees].sort() } : {}),
		...(f.labels.length ? { labels: [...f.labels].sort() } : {}),
		...(f.milestones.length ? { milestones: [...f.milestones].sort() } : {}),
		...(f.authors.length ? { authors: [...f.authors].sort() } : {})
	};
}

/** Which lists the Status filter needs: Done and not planned come from the closed issues, the rest from the open ones. */
export function listsFor(statuses: RepoBucket[]): Record<RepoIssueState, boolean> {
	if (!statuses.length) return { open: true, closed: true };
	return { open: statuses.some((s) => s === 'todo' || s === 'inprogress'), closed: statuses.some((s) => s === 'done' || s === 'notplanned') };
}

/** People on the loaded cards, most assigned first (the avatars beside the search box). */
export function rankPeople(issues: RepoIssue[]): User[] {
	const by = new Map<string, { u: User; n: number }>();
	for (const i of issues) for (const a of i.assignees) by.set(a.login, { u: a, n: (by.get(a.login)?.n ?? 0) + 1 });
	return [...by.values()].sort((x, y) => y.n - x.n || x.u.login.localeCompare(y.u.login)).map((x) => x.u);
}

/** Authors on the loaded cards, most issues first. */
export function rankAuthors(issues: RepoIssue[]): User[] {
	const by = new Map<string, { u: User; n: number }>();
	for (const i of issues) if (i.author) by.set(i.author.login, { u: i.author, n: (by.get(i.author.login)?.n ?? 0) + 1 });
	return [...by.values()].sort((x, y) => y.n - x.n || x.u.login.localeCompare(y.u.login)).map((x) => x.u);
}

export type RepoFacet = 'statuses' | 'assignees' | 'labels' | 'milestones' | 'authors';
/** How many loaded cards each filter value matches on its own (lower-case keys; '-' for nobody or none). */
export function facetCounts(issues: RepoIssue[]): Record<RepoFacet, Map<string, number>> {
	const c = { statuses: new Map(), assignees: new Map(), labels: new Map(), milestones: new Map(), authors: new Map() } as Record<RepoFacet, Map<string, number>>;
	const add = (m: Map<string, number>, k: string) => m.set(k.toLowerCase(), (m.get(k.toLowerCase()) ?? 0) + 1);
	for (const i of issues) {
		add(c.statuses, bucketOf(i));
		if (!i.assignees.length) add(c.assignees, '-');
		for (const a of i.assignees) add(c.assignees, a.login);
		for (const l of i.labels) add(c.labels, l.name);
		add(c.milestones, i.milestone ?? '-');
		if (i.author) add(c.authors, i.author.login);
	}
	return c;
}

/* ---------- Group (swimlanes) ---------- */

export type RepoLaneMode = 'none' | 'assignee' | 'label' | 'milestone' | 'author';
export const LANE_MODES: { id: RepoLaneMode; name: string }[] = [
	{ id: 'none', name: 'None' },
	{ id: 'assignee', name: 'Assignee' },
	{ id: 'label', name: 'Label' },
	{ id: 'milestone', name: 'Milestone' },
	{ id: 'author', name: 'Author' }
];

export interface RepoLane {
	id: string;
	name: string;
	/** Assignee and author lanes: the person (null for "Unassigned"). */
	user?: User | null;
	/** Label lanes: the label's colour. */
	color?: string;
	/** The catch-all lane (Unassigned, No label, No milestone). */
	rest?: boolean;
	items: RepoIssue[];
}

/** Cards in lanes. An issue sits in one lane: its first assignee, or its first label by name. Catch-all lanes go last. */
export function repoLanes(issues: RepoIssue[], mode: RepoLaneMode): RepoLane[] {
	if (mode === 'none') return [{ id: 'all', name: '', items: issues }];
	const lanes = new Map<string, RepoLane>();
	const put = (id: string, make: () => Omit<RepoLane, 'items'>, i: RepoIssue) => {
		const l = lanes.get(id) ?? { ...make(), items: [] };
		l.items.push(i);
		lanes.set(id, l);
	};
	for (const i of issues) {
		if (mode === 'assignee') {
			const a = i.assignees[0];
			if (a) put(`a:${a.login}`, () => ({ id: `a:${a.login}`, name: a.name ?? a.login, user: a }), i);
			else put('rest', () => ({ id: 'rest', name: 'Unassigned', user: null, rest: true }), i);
		} else if (mode === 'author') {
			const a = i.author;
			if (a) put(`u:${a.login}`, () => ({ id: `u:${a.login}`, name: a.name ?? a.login, user: a }), i);
			else put('rest', () => ({ id: 'rest', name: 'Unknown author', user: null, rest: true }), i);
		} else if (mode === 'label') {
			const l = [...i.labels].sort((x, y) => x.name.localeCompare(y.name))[0];
			if (l) put(`l:${l.name}`, () => ({ id: `l:${l.name}`, name: l.name, color: l.color }), i);
			else put('rest', () => ({ id: 'rest', name: 'No label', rest: true }), i);
		} else {
			if (i.milestone) put(`m:${i.milestone}`, () => ({ id: `m:${i.milestone}`, name: i.milestone! }), i);
			else put('rest', () => ({ id: 'rest', name: 'No milestone', rest: true }), i);
		}
	}
	return [...lanes.values()].sort((x, y) => Number(!!x.rest) - Number(!!y.rest) || x.name.localeCompare(y.name));
}

/* ---------- View (this browser) ---------- */

export type RepoCardField = 'labels' | 'milestone' | 'comments' | 'assignee';
export const REPO_CARD_FIELDS: { id: RepoCardField; name: string }[] = [
	{ id: 'labels', name: 'Labels' },
	{ id: 'milestone', name: 'Milestone' },
	{ id: 'comments', name: 'Comment count' },
	{ id: 'assignee', name: 'Assignee' }
];
export interface RepoView {
	columnSize: 'fixed' | 'flex';
	hide: RepoCardField[];
	lanes: RepoLaneMode;
}
export const DEFAULT_REPO_VIEW: RepoView = { columnSize: 'fixed', hide: [], lanes: 'none' };
const VIEW_KEY = 'boardapp:repo-view';

export function loadRepoView(): RepoView {
	try {
		const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<RepoView>;
		return {
			columnSize: v.columnSize === 'flex' ? 'flex' : 'fixed',
			hide: (v.hide ?? []).filter((x) => REPO_CARD_FIELDS.some((f) => f.id === x)),
			lanes: LANE_MODES.some((m) => m.id === v.lanes) ? v.lanes! : 'none'
		};
	} catch {
		return { ...DEFAULT_REPO_VIEW };
	}
}
export function saveRepoView(v: RepoView): void {
	try {
		localStorage.setItem(VIEW_KEY, JSON.stringify(v));
	} catch {
		/* storage blocked: the view lasts for this visit */
	}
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
