import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { vi } from 'vitest';
import { encryptString, randomToken, sha256Hex } from '../src/crypto';
import { app } from '../src/index';

/**
 * GitHub mock. `@cloudflare/vitest-pool-workers` 0.23 no longer ships `fetchMock`, so the global
 * `fetch` is stubbed. GraphQL calls are matched by operation name (every query in the Worker is
 * named), REST calls by `METHOD /path`. Unmatched calls fail the test loudly.
 */
export interface GqlCall {
	kind: 'graphql';
	op: string;
	query: string;
	variables: Record<string, unknown>;
}
export interface RestCall {
	kind: 'rest';
	method: string;
	path: string; // path + search, without the host
	url: string;
	body: unknown;
}
export type Call = GqlCall | RestCall;
/** Reads made after the response that most tests do not care about. */
const BACKGROUND_OPS = new Set(['NotifyIssue', 'GithubTimeline']);
type ReplyFn = (call: Call) => unknown;
type Reply = ReplyFn | Response | Record<string, unknown> | unknown[] | null;

export class GitHubMock {
	calls: Call[] = [];
	private gql = new Map<string, Reply[]>();
	private rest: { re: RegExp; method: string; replies: Reply[] }[] = [];

	/** Reply to a GraphQL operation: the value is the `data` object (or a Response). Several replies are used in order; the last repeats. */
	graphql(op: string, ...replies: Reply[]): this {
		this.gql.set(op, replies);
		return this;
	}
	/** Reply to a REST call. `pattern` is `METHOD /path` where the path may be a regex source. */
	on(method: string, pathRe: string | RegExp, ...replies: Reply[]): this {
		const re = typeof pathRe === 'string' ? new RegExp('^' + pathRe.replace(/[.?+]/g, '\\$&') + '(\\?.*)?$') : pathRe;
		this.rest.push({ method, re, replies });
		return this;
	}
	/** Operation names in order. Background notification reads (NotifyIssue, GithubTimeline) are left out; see gqlCalls for them. */
	ops(): string[] {
		return this.calls.filter((c) => !(c.kind === 'graphql' && BACKGROUND_OPS.has(c.op))).map((c) => (c.kind === 'graphql' ? c.op : `${c.method} ${c.path.split('?')[0]}`));
	}
	gqlCalls(op: string): GqlCall[] {
		return this.calls.filter((c): c is GqlCall => c.kind === 'graphql' && c.op === op);
	}

	private take(replies: Reply[], call: Call): Response {
		const r = replies.length > 1 ? replies.shift()! : replies[0];
		const v = typeof r === 'function' ? (r as (c: Call) => unknown)(call) : r;
		if (v instanceof Response) return v;
		return Response.json(call.kind === 'graphql' ? { data: v } : v);
	}

	fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const req = new Request(input as RequestInfo, init);
		const url = new URL(req.url);
		const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
		if (url.host === 'api.github.com' && url.pathname === '/graphql') {
			const { query, variables } = JSON.parse(text) as { query: string; variables: Record<string, unknown> };
			const op = /^\s*(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? 'anonymous';
			const call: GqlCall = { kind: 'graphql', op, query, variables };
			this.calls.push(call);
			const replies = this.gql.get(op);
			// Notifications read the item after the response; tests that do not care get "not found".
			if (!replies && op === 'NotifyIssue') return Response.json({ data: { node: null } });
			// The github.com change reader runs after every changes poll; tests that do not care get no issues.
			if (!replies && op === 'GithubTimeline') return Response.json({ data: { nodes: [] } });
			if (!replies) throw new Error(`GitHubMock: no reply for GraphQL ${op}`);
			return this.take(replies, call);
		}
		const path = url.host === 'api.github.com' ? url.pathname + url.search : url.host + url.pathname + url.search;
		const call: RestCall = { kind: 'rest', method: req.method, path, url: req.url, body: text ? safeJson(text) : undefined };
		this.calls.push(call);
		const m = this.rest.find((r) => r.method === req.method && r.re.test(path));
		if (!m) throw new Error(`GitHubMock: no reply for ${req.method} ${path}`);
		return this.take(m.replies, call);
	};

	install(): this {
		vi.stubGlobal('fetch', this.fetch);
		return this;
	}
}

function safeJson(t: string): unknown {
	try {
		return JSON.parse(t);
	} catch {
		return t;
	}
}

export function mockGitHub(): GitHubMock {
	return new GitHubMock().install();
}

/** Call the Worker in-process (same isolate as the fetch stub), waiting for waitUntil work. */
export async function call(path: string, init: RequestInit & { cookie?: string; csrf?: boolean } = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	if (init.cookie) headers.set('cookie', init.cookie);
	if (init.csrf !== false && init.method && init.method !== 'GET') headers.set('x-boardapp', '1');
	if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
	const ctx = createExecutionContext();
	const res = await app.fetch(new Request('http://localhost' + path, { ...init, headers }), env, ctx);
	await waitOnExecutionContext(ctx);
	await assertNoTokenLeak(res, `${init.method ?? 'GET'} ${path}`);
	return res;
}

/**
 * GitHub tokens handed out in tests (signIn, OAuth mocks). Every response `call()` returns is scanned for them
 * (body and headers), so the whole suite proves no route or error body ever echoes an access or refresh token.
 */
export const KNOWN_TOKENS = new Set<string>(['gho_test', 'gho_new', 'gho_fresh', 'gho_gone', 'gho_keep', 'gho_old', 'gho_secret', 'ghr_dead', 'ghr_next', 'ghr_once', 'ghr_refresh']);

export async function assertNoTokenLeak(res: Response, label: string): Promise<void> {
	if (res.status === 101 || (res as Response & { webSocket?: unknown }).webSocket) return;
	const text = (await res.clone().text()) + '\n' + [...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n');
	for (const t of KNOWN_TOKENS) if (text.includes(t)) throw new Error(`token leak: ${label} returned a GitHub token`);
}

export const json = (b: unknown) => JSON.stringify(b);

/** Create a user and a session row directly; returns the cookie header value. */
export async function signIn(login = 'alice', token = 'gho_test'): Promise<{ cookie: string; userId: string }> {
	KNOWN_TOKENS.add(token);
	const userId = crypto.randomUUID();
	const githubId = Math.floor(Math.random() * 1e9);
	await env.DB.prepare('insert into users (id, github_id, login) values (?1, ?2, ?3)').bind(userId, githubId, login).run();
	const secret = randomToken();
	await env.DB.prepare('insert into sessions (id, user_id, token_ciphertext, scopes, expires_at) values (?1, ?2, ?3, ?4, ?5)')
		.bind(await sha256Hex(secret), userId, await encryptString(token, env.SESSION_KEY), 'repo,project', new Date(Date.now() + 86400_000).toISOString())
		.run();
	return { cookie: `session=${secret}`, userId };
}
