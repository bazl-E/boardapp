// Repository boards (shared/src/repoBoard.ts): any GitHub repository's issues as a board, without a space.
//
// Reading is public: signed out, GitHub is asked with the OAuth app's own client id and secret, which raise the rate
// limit but can only read public data (the same as link previews). Those answers are cached for two minutes in the
// Cloudflare cache of that location, so a busy repository costs GitHub a few requests, not one per visitor. Signed in,
// the person's own token reads (private repositories they can open work too) and nothing is shared between people.
//
// Writing (move a card, open an issue, comment) needs a session; GitHub decides what the token may change.
import {
	REPO_BOARD_MAX_CLOSED,
	REPO_BOARD_MAX_OPEN,
	REPO_ISSUE_MAX_COMMENTS,
	type RepoBoard,
	type RepoComment,
	type RepoInfo,
	type RepoIssue,
	type RepoIssueDetail,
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
	const keys = [cacheKey('board', owner, repo), ...(n ? [cacheKey('issue', owner, repo, n)] : [])];
	later(c, Promise.all(keys.map((k) => caches.default.delete(k))));
}

async function readBoard(env: Env, session: Session | null, owner: string, repo: string): Promise<{ board: Omit<RepoBoard, 'viewer'>; permission: RepoPermission }> {
	const r = await ghGet<GhRepo>(env, session, `/repos/${owner}/${repo}`);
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
	let issues: RepoIssue[] = [];
	let truncated = false;
	if (r.has_issues) {
		const base = `/repos/${r.full_name}/issues?sort=updated&direction=desc`;
		// All pages at once (GitHub takes a second or two per page); a page after a short one is empty and ignored.
		const pages = Array.from({ length: Math.ceil(REPO_BOARD_MAX_OPEN / 100) }, (_, i) => ghGet<GhIssue[]>(env, session, `${base}&state=open&per_page=100&page=${i + 1}`));
		const [closed, ...open] = await Promise.all([ghGet<GhIssue[]>(env, session, `${base}&state=closed&per_page=${REPO_BOARD_MAX_CLOSED}`), ...pages]);
		const read: GhIssue[] = [];
		for (const page of open) {
			read.push(...page);
			if (page.length < 100) break;
		}
		truncated = open.at(-1)!.length === 100;
		// The issues list has pull requests too: the board shows issues only.
		issues = [...read, ...closed].filter((i) => !i.pull_request).map(toRepoIssue);
	}
	return { board: { repo: info, issues, truncated, fetchedAt: new Date().toISOString() }, permission: session ? permissionOf(r.permissions) : 'none' };
}

/** A space of this app that holds the repository (shown to signed-in people as "Open the space"). */
async function spaceFor(env: Env, fullName: string): Promise<{ key: string } | null> {
	const row = await env.DB.prepare('select s.key from spaces s join space_repos r on r.space_id = s.id where lower(r.repo_full_name) = lower(?1) order by s.created_at limit 1')
		.bind(fullName)
		.first<{ key: string }>();
	return row ? { key: row.key } : null;
}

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
