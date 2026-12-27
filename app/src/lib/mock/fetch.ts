import { routes } from '@boardapp/shared';
import { MockError, MockServer } from './mockServer';

const compiled = Object.keys(routes).map((key) => {
	const sp = key.indexOf(' ');
	const method = key.slice(0, sp);
	const path = key.slice(sp + 1);
	const names: string[] = [];
	const re = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_, n: string) => (names.push(n), '([^/]+)')) + '$');
	return { key, method, re, names };
});

/** Routes that answer signed out, as on the Worker (routes.ts PUBLIC_ROUTES): repository boards and ticket forms. */
const PUBLIC = new Set(['GET /auth/options', 'GET /gh/:owner/:repo', 'GET /gh/:owner/:repo/issues', 'GET /gh/:owner/:repo/issues/:n', 'GET /support/forms/:fid', 'POST /support/forms/:fid/tickets', 'POST /support/ticket', 'POST /support/ticket/messages']);

const json = (status: number, data: unknown) =>
	new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** A `fetch` that answers `/api/...` from the in-memory MockServer, with a little latency. */
export function createMockFetch(server: MockServer, opts: { latency?: number; base?: string; onMutate?: () => void } = {}): typeof fetch {
	const base = opts.base ?? '/api';
	const latency = opts.latency ?? 120;
	return (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://mock.local');
		const method = (init?.method ?? 'GET').toUpperCase();
		const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
		if (latency) await new Promise((r) => setTimeout(r, latency));
		const route = compiled.find((c) => c.method === method && c.re.test(path));
		if (!route) return json(404, { error: { code: 'not_found', message: `No route ${method} ${path}` } });
		// e2e: __mock.slow = { 'POST /items/:iid/rank': 1500 } answers that route as slowly as real GitHub can.
		const extra = server.slow?.[route.key];
		if (extra) await new Promise((r) => setTimeout(r, extra));
		const handler = server.routes[route.key];
		if (!handler) return json(501, { error: { code: 'not_implemented', message: `${route.key} is not in the mock` } });
		if (method !== 'GET' && (init?.headers as Record<string, string> | undefined)?.['x-boardapp'] !== '1')
			return json(403, { error: { code: 'csrf', message: 'Missing X-Boardapp header' } });
		if (!server.signedIn && !route.key.startsWith('POST /auth') && !PUBLIC.has(route.key)) return json(401, { error: { code: 'unauthorized', message: 'Sign in first' } });
		const m = route.re.exec(path)!;
		const params: Record<string, string> = {};
		route.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1]!)));
		const query = Object.fromEntries(url.searchParams.entries());
		let body: unknown = undefined;
		if (typeof init?.body === 'string') body = JSON.parse(init.body);
		// Validate the body against the shared contract, like the Worker does.
		const def = routes[route.key as keyof typeof routes];
		const parsed = def.body.safeParse(body ?? {});
		if (!parsed.success) return json(400, { error: { code: 'invalid', message: 'Invalid request body', details: parsed.error.issues } });
		if (server.failNext === route.key) {
			server.failNext = null;
			return json(502, { error: { code: 'github_error', message: 'GitHub did not accept the change (simulated)' } });
		}
		try {
			const data = handler({ params, query, body: parsed.data });
			if (method !== 'GET') opts.onMutate?.();
			return json(data === null ? 204 : 200, data);
		} catch (e) {
			if (e instanceof MockError)
				return json(e.status, { error: { code: e.code, message: e.message, retryAfter: e.retryAfter, details: (e as MockError & { details?: unknown }).details } });
			return json(500, { error: { code: 'internal', message: (e as Error).message } });
		}
	}) as typeof fetch;
}
