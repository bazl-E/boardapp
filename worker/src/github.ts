/**
 * GitHub client used with the signed-in user's own token. Never log or return the token.
 * Errors are mapped to GitHubError with an HTTP status our API passes on:
 *   401 -> 401 github_unauthorized (token revoked: the app signs the user out)
 *   403/429 rate limits -> 429 rate_limited with retryAfter (seconds)
 *   403 -> 403 forbidden, 404 -> 404 not_found, 422 -> 422 invalid, 5xx -> 502 github_error
 */

import { redactText, redactValue } from './redact';

export const GITHUB_API = 'https://api.github.com';
export const USER_AGENT = 'boardapp';

export class GitHubError extends Error {
	constructor(
		public status: 401 | 403 | 404 | 409 | 422 | 429 | 502,
		public code: 'github_unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'rate_limited' | 'github_error',
		message: string,
		public retryAfter?: number,
		public details?: unknown
	) {
		// GitHub's text is passed on to clients: never let anything token-shaped through.
		super(redactText(message, [], { strict: true }));
		this.details = redactValue(details, [], { strict: true });
		this.name = 'GitHubError';
	}
}

export interface GraphQLErrorItem {
	type?: string;
	message: string;
	path?: (string | number)[];
}

/** Seconds to wait, from `retry-after` or `x-ratelimit-reset`. */
export function retryAfterFrom(headers: Headers, now = Date.now()): number | undefined {
	const ra = headers.get('retry-after');
	if (ra) {
		const n = Number(ra);
		if (Number.isFinite(n)) return Math.max(1, n);
		const t = Date.parse(ra);
		if (!Number.isNaN(t)) return Math.max(1, Math.ceil((t - now) / 1000));
	}
	if (headers.get('x-ratelimit-remaining') === '0') {
		const reset = Number(headers.get('x-ratelimit-reset'));
		if (Number.isFinite(reset) && reset > 0) return Math.max(1, Math.ceil(reset - now / 1000));
		return 60;
	}
	return undefined;
}

/** Map a failed GitHub HTTP response to a GitHubError. */
export async function errorFromResponse(res: Response, secrets: readonly string[] = []): Promise<GitHubError> {
	let message = `GitHub ${res.status}`;
	let details: unknown;
	try {
		const j = (await res.clone().json()) as { message?: string; errors?: unknown };
		if (j.message) message = redactText(String(j.message), secrets);
		details = redactValue(j.errors, secrets);
	} catch {
		/* not JSON */
	}
	const retryAfter = retryAfterFrom(res.headers);
	const isRate = res.status === 429 || (res.status === 403 && (retryAfter !== undefined || /rate limit/i.test(message)));
	if (isRate) return new GitHubError(429, 'rate_limited', message, retryAfter ?? 60);
	switch (res.status) {
		case 401:
			return new GitHubError(401, 'github_unauthorized', 'GitHub token is no longer valid; sign in again');
		case 403:
			return new GitHubError(403, 'forbidden', explainApp(message), undefined, details);
		case 404:
			return new GitHubError(404, 'not_found', message);
		case 409:
			return new GitHubError(409, 'conflict', message, undefined, details);
		case 422:
			return new GitHubError(422, 'invalid', message, undefined, details);
		default:
			return new GitHubError(502, 'github_error', message, undefined, details);
	}
}

/** GitHub's answer to a GitHub App's token outside its repositories and permissions, in words that say what to do. */
function explainApp(message: string): string {
	return /resource not accessible by integration/i.test(message)
		? 'The repositories you chose for boardapp do not cover this. Change them on the Account page. Spaces in a personal account need the sign-in with all repositories, because GitHub gives no app limited to chosen repositories access to personal Projects.'
		: message;
}

/** Map GraphQL `errors[]` (HTTP 200) to a GitHubError. */
export function errorFromGraphQL(raw: GraphQLErrorItem[], secrets: readonly string[] = []): GitHubError {
	const errors = redactValue(raw, secrets);
	const first = errors[0];
	const msg = errors.map((e) => e.message).join('; ');
	switch (first?.type) {
		case 'NOT_FOUND':
			return new GitHubError(404, 'not_found', msg, undefined, errors);
		case 'FORBIDDEN':
		case 'INSUFFICIENT_SCOPES':
			return new GitHubError(403, 'forbidden', explainApp(msg), undefined, errors);
		case 'RATE_LIMITED':
			return new GitHubError(429, 'rate_limited', msg, 60, errors);
		case 'UNPROCESSABLE':
			return new GitHubError(422, 'invalid', msg, undefined, errors);
		default:
			return new GitHubError(502, 'github_error', msg, undefined, errors);
	}
}

/** A JSON body that is already serialised (large uploads: skips JSON.stringify over megabytes of base64). */
export class RawJson {
	constructor(public readonly text: string) {}
}

export interface GitHubOptions {
	fetch?: typeof fetch;
	baseUrl?: string;
}

export class GitHub {
	private f: typeof fetch;
	private base: string;
	constructor(
		private token: string,
		opts: GitHubOptions = {}
	) {
		this.f = opts.fetch ?? ((...a) => fetch(...a));
		this.base = opts.baseUrl ?? GITHUB_API;
	}

	private headers(extra?: HeadersInit): Headers {
		const h = new Headers(extra);
		h.set('authorization', `Bearer ${this.token}`);
		h.set('user-agent', USER_AGENT);
		if (!h.has('accept')) h.set('accept', 'application/vnd.github+json');
		h.set('x-github-api-version', '2022-11-28');
		return h;
	}

	/** Raw request; does not throw. Use for streaming a response straight through. */
	raw(method: string, path: string, body?: unknown, init: { headers?: HeadersInit; signal?: AbortSignal } = {}): Promise<Response> {
		// The token goes only to the GitHub API: an absolute URL (pagination links) must be on the API's own origin.
		const url = /^https?:/i.test(path) ? path : this.base + path;
		if (new URL(url).origin !== new URL(this.base).origin) return Promise.reject(new Error('Refusing to send the GitHub token to another host'));
		const headers = this.headers(init.headers);
		if (body !== undefined) headers.set('content-type', 'application/json');
		const payload = body === undefined ? undefined : body instanceof RawJson ? body.text : JSON.stringify(body);
		return this.f(url, { method, headers, body: payload, signal: init.signal });
	}

	/** REST call. Returns parsed JSON (null for 204). Throws GitHubError. */
	async rest<T = unknown>(method: string, path: string, body?: unknown, init: { headers?: HeadersInit } = {}): Promise<T> {
		const res = await this.raw(method, path, body, init);
		if (!res.ok) throw await errorFromResponse(res, [this.token]);
		if (res.status === 204) return null as T;
		const text = await res.text();
		return (text ? JSON.parse(text) : null) as T;
	}

	/** GraphQL raw (for streaming items through). Throws on HTTP errors only. */
	async graphqlRaw(query: string, variables: Record<string, unknown> = {}, headers?: HeadersInit): Promise<Response> {
		const h = new Headers(headers);
		if (!h.has('graphql-features')) h.set('graphql-features', GRAPHQL_FEATURES['graphql-features']);
		const res = await this.raw('POST', '/graphql', { query, variables }, { headers: h });
		if (!res.ok) throw await errorFromResponse(res, [this.token]);
		return res;
	}

	/**
	 * GraphQL call. Throws GitHubError on HTTP errors and on `errors[]`, unless `allowPartial`,
	 * in which case data and errors are both returned (useful for aliased batch mutations).
	 */
	async graphql<T = unknown>(query: string, variables: Record<string, unknown> = {}, opts: { allowPartial?: boolean; headers?: HeadersInit } = {}): Promise<T> {
		const res = await this.graphqlRaw(query, variables, opts.headers);
		const j = (await res.json()) as { data?: T; errors?: GraphQLErrorItem[] };
		if (j.errors?.length && !(opts.allowPartial && j.data)) throw errorFromGraphQL(j.errors, [this.token]);
		if (j.errors?.length && opts.allowPartial) return { ...(j.data as object), __errors: redactValue(j.errors, [this.token], { strict: true }) } as T;
		return j.data as T;
	}
}

/** GraphQL feature headers we may need (issue types, sub-issues). */
export const GRAPHQL_FEATURES = { 'graphql-features': 'issue_types,sub_issues' };
