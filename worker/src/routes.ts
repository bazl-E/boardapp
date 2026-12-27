import { routes, type RouteKey, type Routes } from '@boardapp/shared/api';
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import type { AppEnv, Session } from './env';
import { HttpError, unauthorized } from './errors';
import { appWritesAfter, appWritesBefore, recordAppWrites } from './github-notify';

/**
 * Route registry. Every route in the shared contract is registered here; a route without a
 * handler answers 501 not_implemented (after auth and input validation, so the contract is live).
 *
 * To implement a route, add a module under `src/handlers/` that calls
 * `implement('GET /spaces', async (c, input) => ...)`, and import it from `src/handlers/index.ts`.
 * The handler gets validated `{ params, query, body }` and returns the response body
 * (or a Response for redirects, 204s and WebSocket upgrades).
 */

export interface RouteInput<K extends RouteKey> {
	params: z.output<Routes[K]['params']>;
	query: z.output<Routes[K]['query']>;
	body: z.output<Routes[K]['body']>;
	/** Present on every route that is not in PUBLIC_ROUTES. */
	session: Session;
}

export type Handler<K extends RouteKey> = (
	c: Context<AppEnv>,
	input: RouteInput<K>
) => Promise<z.input<Routes[K]['response']> | Response> | z.input<Routes[K]['response']> | Response;

const handlers = new Map<RouteKey, Handler<RouteKey>>();

export function implement<K extends RouteKey>(key: K, handler: Handler<K>): void {
	if (!(key in routes)) throw new Error(`unknown route ${key}`);
	handlers.set(key, handler as unknown as Handler<RouteKey>);
}

/** Keys of the routes that have a handler (tests check none is left at 501). */
export function implementedRoutes(): RouteKey[] {
	return [...handlers.keys()];
}

/** Routes that work without a session. */
export const PUBLIC_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>([
	'GET /auth/options',
	'GET /auth/login',
	'GET /auth/callback',
	'POST /webhooks/github',
	'POST /email/confirm',
	'POST /email/unsubscribe',
	// Repository boards read public repositories signed out (handlers/repo-board.ts); signed in, the session is used.
	'GET /gh/:owner/:repo',
	'GET /gh/:owner/:repo/issues',
	'GET /gh/:owner/:repo/issues/:n',
	// Customers of a ticket form have no account (handlers/tickets.ts); 404 unless TICKETS=on.
	'GET /support/forms/:fid',
	'POST /support/forms/:fid/tickets',
	'POST /support/ticket',
	'POST /support/ticket/messages'
]);
/** Mutating routes that skip the `X-Boardapp: 1` check (called by GitHub, not the browser). */
export const NO_CSRF_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>(['POST /webhooks/github', 'POST /email/unsubscribe']);
/** Routes whose body is read raw by the handler (signature checks). */
const RAW_BODY_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>(['POST /webhooks/github', 'POST /items/:iid/attachments', 'POST /email/unsubscribe']);

/** Largest JSON request body (bytes); uploads and the webhook read their raw body with their own limits. */
export const MAX_JSON_BODY = 1024 * 1024;

function zodDetails(e: z.ZodError) {
	return e.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

async function readInput<K extends RouteKey>(c: Context<AppEnv>, key: K, method: string) {
	const def = routes[key];
	const params = def.params.safeParse(c.req.param());
	if (!params.success) throw new HttpError(400, 'invalid', 'Invalid path parameters', undefined, zodDetails(params.error));
	const query = def.query.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
	if (!query.success) throw new HttpError(400, 'invalid', 'Invalid query', undefined, zodDetails(query.error));
	let body: unknown = {};
	if (RAW_BODY_ROUTES.has(key)) {
		body = undefined; // handler reads c.req.raw itself
	} else if (method !== 'GET' && method !== 'HEAD') {
		// JSON bodies are small (a README config is at most 60,000 characters): refuse big ones before reading them.
		const len = Number(c.req.header('content-length'));
		if (Number.isFinite(len) && len > MAX_JSON_BODY) throw new HttpError(413, 'too_large', 'The request is too large');
		const text = await c.req.text();
		if (text.length > MAX_JSON_BODY) throw new HttpError(413, 'too_large', 'The request is too large');
		if (text) {
			try {
				body = JSON.parse(text);
			} catch {
				throw new HttpError(400, 'invalid', 'Body is not JSON');
			}
		}
		const parsed = def.body.safeParse(body);
		if (!parsed.success) throw new HttpError(400, 'invalid', 'Invalid body', undefined, zodDetails(parsed.error));
		body = parsed.data;
	}
	return { params: params.data, query: query.data, body };
}

export function registerRoutes(app: Hono<AppEnv>): void {
	for (const key of Object.keys(routes) as RouteKey[]) {
		const sp = key.indexOf(' ');
		const method = key.slice(0, sp);
		const path = key.slice(sp + 1);
		app.on(method, path, async (c) => {
			if (method !== 'GET' && method !== 'HEAD' && !NO_CSRF_ROUTES.has(key) && c.req.header('x-boardapp') !== '1')
				throw new HttpError(403, 'csrf', 'Missing X-Boardapp header');
			const session = c.get('session');
			if (!PUBLIC_ROUTES.has(key) && !session) throw unauthorized();
			const input = await readInput(c, key, method);
			const handler = handlers.get(key);
			if (!handler) throw new HttpError(501, 'not_implemented', `${key} is not implemented yet`);
			// Changes this request makes on GitHub (app and MCP alike), so the github.com change reader skips them.
			if (session) {
				const before = appWritesBefore(key, input.params as Record<string, string>, input.body);
				if (before.length) await recordAppWrites(c.env, session.user.login, before);
			}
			const out = await handler(c, { ...input, session: session as Session } as RouteInput<RouteKey>);
			if (session) {
				const after = appWritesAfter(key, out);
				if (after.length) await recordAppWrites(c.env, session.user.login, after);
			}
			if (out instanceof Response) return out;
			if (out === null || out === undefined) return c.body(null, 204);
			return c.json(out as object);
		});
	}
}
