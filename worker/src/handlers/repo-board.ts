// Repository boards (shared/src/repoBoard.ts): any GitHub repository's issues as a board, without a space.
//
// Reading is public: signed out, GitHub is asked with the OAuth app's own client id and secret, which raise the rate
// limit but can only read public data (the same as link previews). Those answers are cached for two minutes in the
// Cloudflare cache of that location, so a busy repository costs GitHub a few requests, not one per visitor. Signed in,
// the person's own token reads (private repositories they can open work too) and nothing is shared between people.
//
// Issues come a page at a time (GET /gh/:owner/:repo/issues), so a repository of any size works: one request reads at
// most one page (about 600 KB). The unfiltered board reads GitHub's issue list, which has no depth limit, plus one
// search for the real total on a first page. Any filter (search text, label, assignee) is a GitHub search: it leaves
// pull requests out (the issue list mixes them in, so its pages can be half pull requests) and gives the total in the
// same answer, but stops at 1,000 results.
//
// Load more in a column (`bucket`, `before`) is a search for that column's issues alone, starting at the update time
// where the loaded cards end. Paging by time instead of page number has no 1,000 limit and does not skip issues when
// some move while the board is open.
//
// Writing (move a card, open an issue, comment) needs a session; GitHub decides what the token may change.
import {
	bucketState,
	closedNotPlanned,
	isProgressLabel,
	issueNumberQuery,
	repoColumn,
	REPO_ISSUE_MAX_COMMENTS,
	REPO_PAGE_SIZE,
	REPO_SEARCH_MAX,
	type RepoBoard,
	type RepoBucket,
	type RepoBuckets,
	type RepoComment,
	type RepoInfo,
	type RepoIssue,
	type RepoIssueDetail,
	type RepoIssuePage,
	type RepoIssueQuery,
	type RepoPermission
} from '@boardapp/shared/repoBoard';
import type { Context } from 'hono';
import { gh } from '../ctx';
import type { AppEnv, Env, Session } from '../env';
import { HttpError, invalid } from '../errors';
import { errorFromResponse, GITHUB_API, GitHubError, USER_AGENT } from '../github';
import { implement } from '../routes';

interface GhUser {
	login: string;
	avatar_url?: string | null;
	node_id?: string;
}
interface GhRepo {
	name: string;
	full_name: string;
	owner: GhUser;
	description: string | null;
	private: boolean;
	html_url: string;
	has_issues: boolean;
	permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean };
}
interface GhIssue {
	number: number;
	title: string;
	state: string;
	state_reason?: string | null;
	assignees?: GhUser[] | null;
	labels?: ({ name?: string; color?: string; description?: string | null } | string)[];
	milestone?: { title: string } | null;
	comments?: number;
	user?: GhUser | null;
	created_at: string;
	updated_at: string;
	closed_at?: string | null;
	html_url: string;
	pull_request?: unknown;
	body_html?: string | null;
	/** Search results only. */
	repository_url?: string;
}
interface GhSearch {
	total_count: number;
	items: GhIssue[];
}
interface GhComment {
	id: number;
	user?: GhUser | null;
	body_html?: string | null;
	created_at: string;
	html_url: string;
}

/** Board and issue answers for signed-out visitors live this long in the cache (seconds). */
export const PUBLIC_TTL = 120;
/** "Not found or private" is remembered for a shorter time. */
export const MISSING_TTL = 60;
const FULL = 'application/vnd.github.full+json';
const CACHE_ORIGIN = 'https://repo-board.boardapp.invalid';

const user = (u: GhUser | null | undefined) => (u ? { login: u.login, avatarUrl: u.avatar_url ?? null, ...(u.node_id ? { nodeId: u.node_id } : {}) } : null);

export function toRepoIssue(i: GhIssue): RepoIssue {
	const reason = (i.state_reason ?? '').toUpperCase();
	return {
		number: i.number,
		title: i.title,
		state: i.state === 'closed' ? 'CLOSED' : 'OPEN',
		stateReason: reason === 'COMPLETED' || reason === 'NOT_PLANNED' || reason === 'DUPLICATE' || reason === 'REOPENED' ? reason : null,
		assignees: (i.assignees ?? []).map((a) => user(a)!),
		labels: (i.labels ?? [])
			.map((l) => (typeof l === 'string' ? { name: l, color: '', description: null } : { name: l.name ?? '', color: l.color ?? '', description: l.description ?? null }))
			.filter((l) => l.name),
		milestone: i.milestone?.title ?? null,
		comments: i.comments ?? 0,
		author: user(i.user),
		createdAt: i.created_at,
		updatedAt: i.updated_at,
		closedAt: i.closed_at ?? null,
		url: i.html_url
	};
}

const toComment = (c: GhComment): RepoComment => ({ id: c.id, author: user(c.user), bodyHTML: c.body_html ?? '', createdAt: c.created_at, url: c.html_url });

export function permissionOf(p: GhRepo['permissions']): RepoPermission {
	if (!p) return 'none';
	return p.admin ? 'admin' : p.maintain ? 'maintain' : p.push ? 'write' : p.triage ? 'triage' : p.pull ? 'read' : 'none';
}

function notFoundFor(session: Session | null): HttpError {
	return new HttpError(
		404,
		'not_found',
		session
			? 'This repository does not exist, or your GitHub account cannot open it.'
			: 'This repository does not exist, or it is private. Sign in with GitHub to see a private repository you can open.'
	);
}

/** GET from GitHub with the person's token, or signed out with the OAuth app's own credentials (public data only). */
async function ghGet<T>(env: Env, session: Session | null, path: string, accept = 'application/vnd.github+json'): Promise<T> {
	let res: Response;
	if (session) {
		res = await gh(session).raw('GET', path, undefined, { headers: { accept } });
		if (!res.ok && res.status !== 404 && res.status !== 410) throw await errorFromResponse(res, [session.token]);
	} else {
		const headers: Record<string, string> = { accept, 'user-agent': USER_AGENT, 'x-github-api-version': '2022-11-28' };
		const creds = env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET;
		if (creds) headers.authorization = 'Basic ' + btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`);
		res = await fetch(GITHUB_API + path, { headers });
		// Credentials GitHub no longer accepts: public data still reads without them (at the lower anonymous limit).
		if (res.status === 401 && creds) {
			delete headers.authorization;
			res = await fetch(GITHUB_API + path, { headers });
		}
		if (res.status === 401) throw new GitHubError(502, 'github_error', 'GitHub did not answer. Try again in a moment.');
		if (!res.ok && res.status !== 404 && res.status !== 410) throw await errorFromResponse(res, [env.GITHUB_CLIENT_SECRET ?? ''].filter(Boolean));
	}
	if (res.status === 404) throw notFoundFor(session);
	if (res.status === 410) throw new HttpError(404, 'not_found', 'Issues are turned off for this repository.');
	return (await res.json()) as T;
}

function cacheKey(...parts: (string | number)[]): Request {
	return new Request(`${CACHE_ORIGIN}/v1/${parts.map((p) => encodeURIComponent(String(p).toLowerCase())).join('/')}`);
}

function later(c: Context<AppEnv>, p: Promise<unknown>): void {
	try {
		c.executionCtx.waitUntil(p);
	} catch {
		/* no execution context (unit tests): the promise still runs */
	}
}

/** Signed-out answers, shared by everyone at this Cloudflare location for a short while. */
async function cachedPublic<T>(c: Context<AppEnv>, key: Request, load: () => Promise<T>): Promise<T> {
	const cache = typeof caches !== 'undefined' ? caches.default : null;
	const hit = cache ? await cache.match(key) : undefined;
	if (hit) {
		const v = (await hit.json()) as { missing?: string; value?: T };
		if (v.missing) throw new HttpError(404, 'not_found', v.missing);
		return v.value as T;
	}
	const store = (body: unknown, ttl: number) => {
		if (!cache) return;
		const put = cache.put(key, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttl}` } }));
		later(c, put);
	};
	try {
		const value = await load();
		store({ value }, PUBLIC_TTL);
		return value;
	} catch (e) {
		if (e instanceof HttpError && e.status === 404) store({ missing: e.message }, MISSING_TTL);
		throw e;
	}
}

/** After a change, signed-out visitors here see it at once instead of after the cache time. */
function forgetPublic(c: Context<AppEnv>, owner: string, repo: string, n?: number): void {
	if (typeof caches === 'undefined') return;
	const none = Array(4).fill('[]');
	const keys = [cacheKey('list', owner, repo, 'open', 1, '', ...none, '', ''), cacheKey('list', owner, repo, 'closed', 1, '', ...none, '', ''), ...(n ? [cacheKey('issue', owner, repo, n)] : [])];
	later(c, Promise.all(keys.map((k) => caches.default.delete(k))));
}

async function readBoard(env: Env, session: Session | null, owner: string, repo: string): Promise<{ board: Omit<RepoBoard, 'viewer'>; permission: RepoPermission }> {
	// The labels page fails along with a missing repository; the repository's own answer says why.
	const [r, labels, milestones] = await Promise.all([
		ghGet<GhRepo>(env, session, `/repos/${owner}/${repo}`),
		ghGet<{ name: string; color?: string }[]>(env, session, `/repos/${owner}/${repo}/labels?per_page=100`).catch(() => []),
		ghGet<{ title: string }[]>(env, session, `/repos/${owner}/${repo}/milestones?state=open&sort=due_on&per_page=100`).catch(() => [])
	]);
	const info: RepoInfo = {
		owner: r.owner.login,
		name: r.name,
		fullName: r.full_name,
		description: r.description,
		private: r.private,
		url: r.html_url,
		ownerAvatarUrl: r.owner.avatar_url ?? null,
		hasIssues: r.has_issues
	};
	const board = {
		repo: info,
		labels: r.has_issues ? labels.filter((l) => l.name).map((l) => ({ name: l.name, color: l.color ?? '' })) : [],
		milestones: r.has_issues ? milestones.map((m) => m.title).filter(Boolean) : [],
		fetchedAt: new Date().toISOString()
	};
	return { board, permission: session ? permissionOf(r.permissions) : 'none' };
}

/** Qualifiers that would reach outside this repository are dropped from search text; the rest (author:, milestone:...) work. */
export function searchText(q: string): string {
	return q
		.replace(/(^|\s)-?(?:repo|org|user|owner):\S*/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

const quoted = (s: string) => `"${s.replace(/"/g, '')}"`;
/** Values of one filter: any of them (GitHub's advanced search takes OR inside parentheses). */
const anyOf = (terms: string[]) => (terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0]!);

/** GitHub search for this repository's issues in one state, with the filters (each list OR'ed, the lists AND'ed). */
export function searchQuery(owner: string, repo: string, f: RepoIssueQuery): string {
	const parts = [`repo:${owner}/${repo}`, 'is:issue', `is:${f.state}`];
	if (f.assignees?.length) parts.push(anyOf(f.assignees.map((a) => (a === '-' ? 'no:assignee' : `assignee:${a}`))));
	if (f.labels?.length) parts.push(anyOf(f.labels.map((l) => `label:${quoted(l)}`)));
	if (f.milestones?.length) parts.push(anyOf(f.milestones.map((m) => (m === '-' ? 'no:milestone' : `milestone:${quoted(m)}`))));
	if (f.authors?.length) parts.push(anyOf(f.authors.map((a) => `author:${a}`)));
	const text = f.q ? searchText(f.q) : '';
	if (text) parts.push(text);
	return parts.join(' ');
}

const searchPath = (q: string, perPage: number, page: number) =>
	`/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${perPage}&page=${page}&advanced_search=true`;

/** GitHub's search refuses a search it cannot run (a repository it cannot see, a broken qualifier) with 422. */
async function ghSearch(env: Env, session: Session | null, path: string): Promise<GhSearch> {
	try {
		return await ghGet<GhSearch>(env, session, path);
	} catch (e) {
		if (e instanceof GitHubError && e.status === 422) throw new HttpError(400, 'invalid', "GitHub's search did not accept this search. Try other words.");
		throw e;
	}
}

/** Column totals counted from the issues themselves (every match is on this page). */
function bucketsOf(state: RepoIssueQuery['state'], issues: RepoIssue[]): RepoBuckets {
	if (state === 'open') {
		const todo = issues.filter((i) => repoColumn(i) === 'todo').length;
		return { todo, inprogress: issues.length - todo };
	}
	const notplanned = issues.filter(closedNotPlanned).length;
	return { done: issues.length - notplanned, notplanned };
}

const NOT_PLANNED = '(reason:"not planned" OR reason:duplicate)';
/** GitHub search words for one column's issues, the same rule as `repoColumn` (`progress`: the repository's progress labels). */
export function bucketWords(b: RepoBucket, progress: string[]): string {
	if (b === 'todo') return ['no:assignee', ...progress.map((l) => `-label:${quoted(l)}`)].join(' ');
	if (b === 'inprogress') return anyOf(['assignee:*', ...progress.map((l) => `label:${quoted(l)}`)]);
	return b === 'done' ? '-reason:"not planned" -reason:duplicate' : NOT_PLANNED;
}

/**
 * Column totals from GitHub's search, for a list with more than one page: To do is open, nobody assigned and no
 * progress label (In progress is the rest of the open ones); closed as not planned or as a duplicate is counted apart
 * from the other closed ones, for the Status filter. `labels` are the repository's label names, for its progress labels.
 */
async function bucketsFromSearch(env: Env, session: Session | null, owner: string, repo: string, f: RepoIssueQuery, total: number, labels: () => Promise<string[]>): Promise<RepoBuckets | null> {
	try {
		if (f.state === 'open') {
			const words = bucketWords('todo', (await labels()).filter(isProgressLabel));
			const todo = (await ghSearch(env, session, searchPath(`${searchQuery(owner, repo, f)} ${words}`, 1, 1))).total_count;
			return { todo: Math.min(todo, total), inprogress: Math.max(0, total - todo) };
		}
		const notplanned = (await ghSearch(env, session, searchPath(`${searchQuery(owner, repo, f)} ${bucketWords('notplanned', [])}`, 1, 1))).total_count;
		return { done: Math.max(0, total - notplanned), notplanned: Math.min(notplanned, total) };
	} catch {
		return null; // the column totals are extra: a busy search must not stop the board
	}
}

/** A second earlier (GitHub's times are whole seconds). */
const secondBefore = (iso: string) => new Date(Date.parse(iso) - 1000).toISOString().replace('.000Z', 'Z');

/** One page of open or closed issues (newest update first) with the filters, and the real totals on the first page. */
async function readList(env: Env, session: Session | null, owner: string, repo: string, f: RepoIssueQuery): Promise<RepoIssuePage> {
	const issue = (i: GhIssue) => !i.pull_request;
	// Search results name their repository: anything else is dropped (the issue list follows a renamed repository).
	const here = (i: GhIssue) => issue(i) && !!i.repository_url?.toLowerCase().endsWith(`/repos/${owner}/${repo}`.toLowerCase());
	const first = f.page === 1;
	/** Totals for the first page: counted here when every match is on it, else from GitHub's search. */
	const withBuckets = async (p: Omit<RepoIssuePage, 'buckets'>, fromSearch?: () => Promise<RepoBuckets | null>): Promise<RepoIssuePage> => {
		if (!first || p.total == null) return { ...p, buckets: null };
		if (p.nextPage == null && !p.capped) return { ...p, buckets: bucketsOf(f.state, p.issues) };
		return { ...p, buckets: fromSearch ? await fromSearch() : null };
	};
	// The repository's labels name its progress labels (To do leaves them out): read only when a column total needs them.
	let labelsP: Promise<string[]> | undefined;
	const labels = () =>
		(labelsP ??= ghGet<{ name: string }[]>(env, session, `/repos/${owner}/${repo}/labels?per_page=100`).then(
			(l) => l.map((x) => x.name),
			() => []
		));

	// Load more in one column: that column's issues from where the loaded cards end.
	if (f.before) {
		const words = f.bucket ? bucketWords(f.bucket, f.state === 'open' ? (await labels()).filter(isProgressLabel) : []) : '';
		const q = [searchQuery(owner, repo, f), words, `updated:<=${f.before}`].filter(Boolean).join(' ');
		const res = await ghSearch(env, session, searchPath(q, REPO_PAGE_SIZE, 1));
		const last = res.items.at(-1)?.updated_at;
		// A whole page updated in the same second would ask for itself again: step past it.
		const nextBefore = last && res.total_count > res.items.length ? (last < f.before ? last : secondBefore(f.before)) : null;
		return { issues: res.items.filter(here).map(toRepoIssue), total: null, nextPage: null, capped: false, nextBefore, buckets: null };
	}

	// `#12`: that one issue, in whichever list matches its state.
	const n = issueNumberQuery(f.q);
	if (n != null) {
		if (f.page > 1) return { issues: [], total: null, nextPage: null, capped: false, nextBefore: null, buckets: null };
		const one = await ghGet<GhIssue>(env, session, `/repos/${owner}/${repo}/issues/${n}`).catch((e) => {
			if (e instanceof HttpError && e.status === 404) return null;
			throw e;
		});
		const issues = one && issue(one) && one.state === f.state ? [toRepoIssue(one)] : [];
		return withBuckets({ issues, total: issues.length, nextPage: null, capped: false, nextBefore: null });
	}

	// A filter: GitHub's search (issues only, results and total in one answer; it stops at 1,000 results).
	if ((f.q && searchText(f.q)) || f.assignees || f.labels || f.milestones || f.authors) {
		const lastPage = REPO_SEARCH_MAX / REPO_PAGE_SIZE;
		if (f.page > lastPage) return { issues: [], total: null, nextPage: null, capped: true, nextBefore: null, buckets: null };
		const res = await ghSearch(env, session, searchPath(searchQuery(owner, repo, f), REPO_PAGE_SIZE, f.page));
		const reach = Math.min(res.total_count, REPO_SEARCH_MAX);
		const nextPage = f.page * REPO_PAGE_SIZE < reach && res.items.length === REPO_PAGE_SIZE ? f.page + 1 : null;
		const capped = nextPage == null && res.total_count > REPO_SEARCH_MAX;
		const nextBefore = nextPage != null || capped ? (res.items.at(-1)?.updated_at ?? null) : null;
		const page = { issues: res.items.filter(here).map(toRepoIssue), total: res.total_count, nextPage, capped, nextBefore };
		return withBuckets(page, () => bucketsFromSearch(env, session, owner, repo, f, res.total_count, labels));
	}

	// No filter: the issue list (no depth limit), with the total from a one-result search on the first page. The
	// column totals start as soon as the total is known when there is more than a page of issues.
	const qs = new URLSearchParams({ state: f.state, sort: 'updated', direction: 'desc', per_page: String(REPO_PAGE_SIZE), page: String(f.page) });
	const totalP: Promise<number | null> = first
		? ghSearch(env, session, searchPath(searchQuery(owner, repo, { state: f.state, page: 1 }), 1, 1)).then(
				(r) => r.total_count,
				() => null // the total is extra: a busy search (30 a minute) must not stop the board
			)
		: Promise.resolve(null);
	const early = totalP.then((t) => (t != null && t > REPO_PAGE_SIZE ? bucketsFromSearch(env, session, owner, repo, f, t, labels) : undefined));
	const [raw, count] = await Promise.all([ghGet<GhIssue[]>(env, session, `/repos/${owner}/${repo}/issues?${qs}`), totalP]);
	// The issue list has pull requests too: the board shows issues only.
	const more = raw.length === REPO_PAGE_SIZE;
	const page = { issues: raw.filter(issue).map(toRepoIssue), total: count, nextPage: more ? f.page + 1 : null, capped: false, nextBefore: more ? raw.at(-1)!.updated_at : null };
	// `early` is undefined when it did not start (a page or less, by the total): ask now if the page still has more.
	return withBuckets(page, async () => {
		const e = await early;
		return e !== undefined ? e : count != null ? bucketsFromSearch(env, session, owner, repo, f, count, labels) : null;
	});
}

/** A space of this app that holds the repository (shown to signed-in people as "Open the space"). */
async function spaceFor(env: Env, fullName: string): Promise<{ key: string } | null> {
	const row = await env.DB.prepare('select s.key from spaces s join space_repos r on r.space_id = s.id where lower(r.repo_full_name) = lower(?1) order by s.created_at limit 1')
		.bind(fullName)
		.first<{ key: string }>();
	return row ? { key: row.key } : null;
}

implement('GET /gh/:owner/:repo/issues', async (c, { params, query, session }) => {
	if (query.bucket && !query.before) throw invalid('A column is read from a time: send `before` with `bucket`');
	if (query.bucket && bucketState(query.bucket) !== query.state) throw invalid('That column is not in this list');
	const s = session ?? null;
	if (s) return readList(c.env, s, params.owner, params.repo, query);
	const lists = [query.assignees, query.labels, query.milestones, query.authors].map((l) => JSON.stringify(l ?? []));
	const key = cacheKey('list', params.owner, params.repo, query.state, query.page, query.q ?? '', ...lists, query.bucket ?? '', query.before ?? '');
	return cachedPublic(c, key, () => readList(c.env, null, params.owner, params.repo, query));
});

implement('GET /gh/:owner/:repo', async (c, { params, session }) => {
	const s = session ?? null;
	if (!s) {
		const { board } = await cachedPublic(c, cacheKey('board', params.owner, params.repo), () => readBoard(c.env, null, params.owner, params.repo));
		return { ...board, viewer: { signedIn: false, login: null, permission: 'none', space: null } } satisfies RepoBoard;
	}
	const { board, permission } = await readBoard(c.env, s, params.owner, params.repo);
	return { ...board, viewer: { signedIn: true, login: s.user.login, permission, space: await spaceFor(c.env, board.repo.fullName) } } satisfies RepoBoard;
});

async function readIssue(env: Env, session: Session | null, owner: string, repo: string, n: number): Promise<RepoIssueDetail> {
	const i = await ghGet<GhIssue>(env, session, `/repos/${owner}/${repo}/issues/${n}`, FULL);
	const comments = i.comments ? await ghGet<GhComment[]>(env, session, `/repos/${owner}/${repo}/issues/${n}/comments?per_page=${REPO_ISSUE_MAX_COMMENTS}`, FULL) : [];
	return {
		...toRepoIssue(i),
		isPullRequest: !!i.pull_request,
		bodyHTML: i.body_html ?? '',
		commentList: comments.map(toComment),
		moreComments: (i.comments ?? 0) > comments.length
	};
}

implement('GET /gh/:owner/:repo/issues/:n', async (c, { params, session }) => {
	const s = session ?? null;
	if (s) return readIssue(c.env, s, params.owner, params.repo, params.n);
	return cachedPublic(c, cacheKey('issue', params.owner, params.repo, params.n), () => readIssue(c.env, null, params.owner, params.repo, params.n));
});

implement('PATCH /gh/:owner/:repo/issues/:n', async (c, { params, body, session }) => {
	const payload: Record<string, unknown> = {};
	if (body.state) payload.state = body.state;
	if (body.state === 'closed') payload.state_reason = body.stateReason ?? 'completed';
	if (body.state === 'open') payload.state_reason = 'reopened';
	if (body.assignees) payload.assignees = body.assignees;
	if (body.labels) payload.labels = body.labels;
	if (!Object.keys(payload).length) throw invalid('Nothing to change');
	const i = await gh(session).rest<GhIssue>('PATCH', `/repos/${params.owner}/${params.repo}/issues/${params.n}`, payload);
	forgetPublic(c, params.owner, params.repo, params.n);
	return toRepoIssue(i);
});

implement('POST /gh/:owner/:repo/issues', async (c, { params, body, session }) => {
	const i = await gh(session).rest<GhIssue>('POST', `/repos/${params.owner}/${params.repo}/issues`, { title: body.title, ...(body.body ? { body: body.body } : {}) });
	forgetPublic(c, params.owner, params.repo);
	return toRepoIssue(i);
});

implement('POST /gh/:owner/:repo/issues/:n/comments', async (c, { params, body, session }) => {
	const cm = await gh(session).rest<GhComment>('POST', `/repos/${params.owner}/${params.repo}/issues/${params.n}/comments`, { body: body.body }, { headers: { accept: FULL } });
	forgetPublic(c, params.owner, params.repo, params.n);
	return toComment(cm);
});
