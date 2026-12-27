import { z } from 'zod';
import { Label, User } from './domain';

/**
 * Repository boards (`/gh/:owner/:repo`): any GitHub repository's issues as a board, without a space.
 *
 * Swap github.com for the website's address in a repository link (boardapp.alcovetasks.com/owner/repo) and the
 * website forwards to the app's /gh/owner/repo; `/owner/repo/issues/12` opens issue 12 on the board.
 *
 * - Signed out: public repositories only, read with the OAuth app's own credentials (public data, cached briefly).
 *   Moving a card, commenting or opening an issue asks the person to sign in.
 * - Signed in: the person's own token, so private repositories they can open on GitHub work too. What they can
 *   change follows their permission on the repository: write access moves cards (close, reopen, assign); anyone
 *   signed in can open issues and comment, as on github.com.
 *
 * Issues load a page at a time (open and closed separately, newest update first) with GitHub's real totals, so a
 * repository of any size works: a request never reads more than one page. Search, label and assignee filters run on
 * GitHub, so they find matches among all the issues, not only the loaded ones. The first page of open issues fills To do
 * and In progress together; after that each column loads its own issues (`bucket` and `before`).
 *
 * A plain repository has no status field, so the column comes from the issue itself:
 * - Done: closed. Closed as not planned or as a duplicate is there too, with a grey badge.
 * - In progress: open and assigned, or with a progress label (in progress, doing, wip, in review...).
 * - To do: every other open issue.
 */

export const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

export function validRepoPath(owner: string, repo: string): boolean {
	return OWNER_RE.test(owner) && REPO_RE.test(repo);
}

/**
 * Issues per page (GitHub's largest page). A page of GitHub's issue list is about 600 KB of JSON: one page per request
 * keeps a board well inside the free plan's 10 ms of CPU and 50 GitHub requests per request.
 */
export const REPO_PAGE_SIZE = 100;
/** GitHub's search returns at most this many results for one search (the total is still exact). */
export const REPO_SEARCH_MAX = 1000;
/** Comments shown on an issue (the rest are a link to GitHub). */
export const REPO_ISSUE_MAX_COMMENTS = 50;

export const RepoColumn = z.enum(['todo', 'inprogress', 'done']);
export type RepoColumn = z.infer<typeof RepoColumn>;
export const REPO_COLUMNS: readonly { id: RepoColumn; name: string }[] = [
	{ id: 'todo', name: 'To do' },
	{ id: 'inprogress', name: 'In progress' },
	{ id: 'done', name: 'Done' }
];

export const RepoIssue = z.object({
	number: z.number().int(),
	title: z.string(),
	state: z.enum(['OPEN', 'CLOSED']),
	stateReason: z.enum(['COMPLETED', 'NOT_PLANNED', 'DUPLICATE', 'REOPENED']).nullable(),
	assignees: z.array(User),
	labels: z.array(Label),
	milestone: z.string().nullable(),
	comments: z.number().int(),
	author: User.nullable(),
	createdAt: z.string(),
	updatedAt: z.string(),
	closedAt: z.string().nullable(),
	url: z.string()
});
export type RepoIssue = z.infer<typeof RepoIssue>;

export const RepoComment = z.object({
	id: z.number(),
	author: User.nullable(),
	bodyHTML: z.string(),
	createdAt: z.string(),
	url: z.string()
});
export type RepoComment = z.infer<typeof RepoComment>;

export const RepoIssueDetail = RepoIssue.extend({
	isPullRequest: z.boolean(),
	/** GitHub's rendered HTML (the app sanitises it before showing it). */
	bodyHTML: z.string(),
	commentList: z.array(RepoComment),
	/** More comments than `commentList` holds (the rest are on GitHub). */
	moreComments: z.boolean()
});
export type RepoIssueDetail = z.infer<typeof RepoIssueDetail>;

export const RepoPermission = z.enum(['none', 'read', 'triage', 'write', 'maintain', 'admin']);
export type RepoPermission = z.infer<typeof RepoPermission>;

export const RepoInfo = z.object({
	owner: z.string(),
	name: z.string(),
	fullName: z.string(),
	description: z.string().nullable(),
	private: z.boolean(),
	url: z.string(),
	ownerAvatarUrl: z.string().nullable(),
	/** Issues are turned on for the repository. */
	hasIssues: z.boolean()
});
export type RepoInfo = z.infer<typeof RepoInfo>;

export const RepoViewer = z.object({
	signedIn: z.boolean(),
	login: z.string().nullable(),
	permission: RepoPermission,
	/** A space of this app that holds the repository (signed in only). */
	space: z.object({ key: z.string() }).nullable()
});
export type RepoViewer = z.infer<typeof RepoViewer>;

export const RepoBoard = z.object({
	repo: RepoInfo,
	/** The repository's labels (its first 100), for the Label filter. */
	labels: z.array(z.object({ name: z.string(), color: z.string() })),
	/** Its open milestones (the first 100), for the Milestone filter. */
	milestones: z.array(z.string()),
	viewer: RepoViewer,
	fetchedAt: z.string()
});
export type RepoBoard = z.infer<typeof RepoBoard>;

export const RepoIssueState = z.enum(['open', 'closed']);
export type RepoIssueState = z.infer<typeof RepoIssueState>;

/** A list in the query string: JSON (`["bug","needs info"]`), so a name may hold a comma. */
const listParam = <T extends z.ZodTypeAny>(item: T) =>
	z.preprocess((v) => {
		if (typeof v !== 'string') return v;
		try {
			return JSON.parse(v);
		} catch {
			return v;
		}
	}, z.array(item).min(1).max(20));
const LoginOrNone = z.union([z.literal('-'), z.string().regex(OWNER_RE)]);

/**
 * Filters that run on GitHub's search (values in one list are OR'ed, the lists AND'ed). `q` is search text, or `#12`
 * for one issue; '-' in `assignees` is nobody, in `milestones` no milestone.
 */
export const RepoIssueFilter = z.object({
	q: z.string().trim().min(1).max(200).optional(),
	assignees: listParam(LoginOrNone).optional(),
	labels: listParam(z.string().min(1).max(50)).optional(),
	milestones: listParam(z.string().min(1).max(255)).optional(),
	authors: listParam(z.string().regex(OWNER_RE)).optional()
});
export type RepoIssueFilter = z.infer<typeof RepoIssueFilter>;

/** Where an issue counts: its column, or closed as not planned (or as a duplicate). */
export const RepoBucket = z.enum(['todo', 'inprogress', 'done', 'notplanned']);
export type RepoBucket = z.infer<typeof RepoBucket>;
/** The list (open or closed issues) that holds a bucket. */
export const bucketState = (b: RepoBucket): RepoIssueState => (b === 'todo' || b === 'inprogress' ? 'open' : 'closed');

export const RepoIssueQuery = RepoIssueFilter.extend({
	state: RepoIssueState,
	page: z.coerce.number().int().min(1).max(100_000),
	/** Load more in one column: only that part of the list (with `before`). */
	bucket: RepoBucket.optional(),
	/** Load more in one column: issues last updated at this time or earlier (the last answer's `nextBefore`). `page` stays 1. */
	before: z.string().datetime().optional()
});
export type RepoIssueQuery = z.infer<typeof RepoIssueQuery>;

/**
 * How many of a list's `total` fall in each column (first page only): the open list splits into To do and In progress,
 * the closed list into Done and closed as not planned (or as a duplicate).
 */
export const RepoBuckets = z.object({ todo: z.number().int(), inprogress: z.number().int(), done: z.number().int(), notplanned: z.number().int() }).partial();
export type RepoBuckets = z.infer<typeof RepoBuckets>;

/** One page of a repository's open or closed issues. */
export const RepoIssuePage = z.object({
	issues: z.array(RepoIssue),
	/** Every issue in this state that matches, on GitHub (first page only; null when GitHub's search did not answer). */
	total: z.number().int().nullable(),
	nextPage: z.number().int().nullable(),
	/** GitHub's search stopped at REPO_SEARCH_MAX results: the rest need a narrower search. */
	capped: z.boolean(),
	/** Where a column's Load more goes on (`before`): this page's last update time; null when there is nothing after it. */
	nextBefore: z.string().nullable(),
	/** The total per column (first page only; null when GitHub's search did not say). */
	buckets: RepoBuckets.nullable()
});
export type RepoIssuePage = z.infer<typeof RepoIssuePage>;

/** `#12` or `12`: one issue by its number. */
export function issueNumberQuery(q: string | undefined): number | null {
	const m = /^#?(\d{1,8})$/.exec((q ?? '').trim());
	return m ? Number(m[1]) : null;
}

/** A change to one issue: only the parts sent change (assignees and labels replace the whole set). */
export const RepoIssueWrite = z
	.object({
		state: z.enum(['open', 'closed']).optional(),
		stateReason: z.enum(['completed', 'not_planned']).optional(),
		assignees: z.array(z.string().min(1).max(39)).max(10).optional(),
		labels: z.array(z.string().min(1).max(50)).max(100).optional()
	})
	.strict();
export type RepoIssueWrite = z.infer<typeof RepoIssueWrite>;

const PROGRESS_LABEL = /^(?:status\s*[:/-]?\s*)?(?:in[\s_-]?progress|doing|wip|work[\s_-]in[\s_-]progress|started|in[\s_-]?review)$/i;

/** Labels that put an open issue in In progress. */
export function isProgressLabel(name: string): boolean {
	return PROGRESS_LABEL.test(name.trim());
}

export function repoColumn(i: Pick<RepoIssue, 'state' | 'assignees' | 'labels'>): RepoColumn {
	if (i.state === 'CLOSED') return 'done';
	if (i.assignees.length || i.labels.some((l) => isProgressLabel(l.name))) return 'inprogress';
	return 'todo';
}

/** Closed as not planned or as a duplicate: in Done with a grey badge. */
export function closedNotPlanned(i: Pick<RepoIssue, 'state' | 'stateReason'>): boolean {
	return i.state === 'CLOSED' && (i.stateReason === 'NOT_PLANNED' || i.stateReason === 'DUPLICATE');
}

/** The grey badge of an issue closed without being done (null for every other issue). */
export const closedBadge = (i: Pick<RepoIssue, 'state' | 'stateReason'>): string | null => (closedNotPlanned(i) ? (i.stateReason === 'DUPLICATE' ? 'Duplicate' : 'Not planned') : null);

export const bucketOf = (i: Pick<RepoIssue, 'state' | 'stateReason' | 'assignees' | 'labels'>): RepoBucket => (closedNotPlanned(i) ? 'notplanned' : repoColumn(i));

/**
 * The change that moves an issue to column `to` for the signed-in person `me` (null: it is there already).
 * - Done: close as completed.
 * - In progress: reopen when closed; assign `me` when it would otherwise land in To do.
 * - To do: reopen when closed; remove the assignees and the progress labels.
 */
export function repoMove(i: RepoIssue, to: RepoColumn, me: string): RepoIssueWrite | null {
	if (repoColumn(i) === to) return null;
	if (to === 'done') return { state: 'closed', stateReason: 'completed' };
	const w: RepoIssueWrite = {};
	if (i.state === 'CLOSED') w.state = 'open';
	const progress = i.labels.some((l) => isProgressLabel(l.name));
	if (to === 'inprogress') {
		if (!i.assignees.length && !progress) w.assignees = [me];
	} else {
		if (i.assignees.length) w.assignees = [];
		if (progress) w.labels = i.labels.filter((l) => !isProgressLabel(l.name)).map((l) => l.name);
	}
	return w;
}

/** The issue as it looks after `w` (for showing a move before GitHub answers). */
export function applyRepoWrite(i: RepoIssue, w: RepoIssueWrite, me: { login: string; avatarUrl?: string | null } | null): RepoIssue {
	const out: RepoIssue = { ...i, updatedAt: new Date().toISOString() };
	if (w.state === 'closed') Object.assign(out, { state: 'CLOSED', stateReason: w.stateReason === 'not_planned' ? 'NOT_PLANNED' : 'COMPLETED', closedAt: out.updatedAt });
	if (w.state === 'open') Object.assign(out, { state: 'OPEN', stateReason: 'REOPENED', closedAt: null });
	if (w.assignees)
		out.assignees = w.assignees.map((login) => i.assignees.find((a) => a.login === login) ?? (me && me.login === login ? { login, avatarUrl: me.avatarUrl ?? null } : { login }));
	if (w.labels) out.labels = i.labels.filter((l) => w.labels!.includes(l.name));
	return out;
}

/** Text for a toast after a move: what changed on GitHub. */
export function repoMoveText(i: RepoIssue, w: RepoIssueWrite, to: RepoColumn): string {
	const name = REPO_COLUMNS.find((c) => c.id === to)!.name;
	const parts: string[] = [];
	if (w.state === 'closed') parts.push('closed');
	if (w.state === 'open') parts.push('reopened');
	if (w.assignees?.length) parts.push(`assigned to ${w.assignees.join(', ')}`);
	else if (w.assignees && i.assignees.length) parts.push(`unassigned ${i.assignees.map((a) => a.login).join(', ')}`);
	if (w.labels) parts.push('progress label removed');
	return `#${i.number} moved to ${name}${parts.length ? `: ${parts.join(', ')}` : ''}.`;
}

const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({
		params: (d.params ?? z.object({}).strict()) as P,
		query: (d.query ?? z.object({}).strict()) as Q,
		body: (d.body ?? z.object({}).strict()) as B,
		response: d.response
	}) as const;

const OwnerRepo = z.object({ owner: z.string().regex(OWNER_RE), repo: z.string().regex(REPO_RE) });
const OwnerRepoN = OwnerRepo.extend({ n: z.coerce.number().int().positive().max(10_000_000) });

export const repoBoardRouteShapes = {
	/** Public: a repository for its board: details, labels and what the viewer may do (signed out: public only). */
	'GET /gh/:owner/:repo': r({ params: OwnerRepo, response: RepoBoard }),
	/** Public: one page of open or closed issues, newest update first, filtered on GitHub. */
	'GET /gh/:owner/:repo/issues': r({ params: OwnerRepo, query: RepoIssueQuery, response: RepoIssuePage }),
	/** Public: one issue (or pull request) with its first comments. */
	'GET /gh/:owner/:repo/issues/:n': r({ params: OwnerRepoN, response: RepoIssueDetail }),
	'POST /gh/:owner/:repo/issues': r({
		params: OwnerRepo,
		body: z.object({ title: z.string().trim().min(1).max(256), body: z.string().max(65_536).optional() }),
		response: RepoIssue
	}),
	'PATCH /gh/:owner/:repo/issues/:n': r({ params: OwnerRepoN, body: RepoIssueWrite, response: RepoIssue }),
	'POST /gh/:owner/:repo/issues/:n/comments': r({ params: OwnerRepoN, body: z.object({ body: z.string().trim().min(1).max(65_536) }), response: RepoComment })
};
