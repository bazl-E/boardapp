import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv, RateLimitBinding } from './env';
import { errorJson, HttpError } from './errors';

/**
 * API rate limits:
 * - 120 requests a minute per signed-in session,
 * - 60 a minute per IP for requests without a session,
 * - 20 a minute per IP for the sign-in routes (`/auth/login`, `/auth/callback`), on top of the above.
 * GitHub's webhook deliveries are not limited here (they are signed, and GitHub retries nothing on 429).
 *
 * Over the limit: 429 `too_many_requests` with `Retry-After` (seconds) and `retryAfter` in the body.
 *
 * Where the counts live: a D1 write or a Durable Object call per API request would use the free plan's
 * daily D1 write and DO request budgets as fast as the Worker request budget itself, so neither is used.
 * When the Workers Rate Limiting bindings are configured (free, counted per Cloudflare location) they
 * decide; otherwise each Worker isolate keeps fixed one-minute windows in memory. Cloudflare usually keeps
 * one user's requests on the same isolate, so that still stops a single runaway client or script.
 */

export const LIMITS = {
	session: 120,
	ip: 60,
	signin: 20,
	ticket: 5
} as const;
export const WINDOW_MS = 60_000;

const SIGNIN_PATHS = new Set(['/api/auth/login', '/api/auth/callback']);
const EXEMPT_PATHS = new Set(['/api/webhooks/github', '/api/health']);

/** Fixed one-minute windows in this isolate's memory. Exported for tests. */
export class MemoryLimiter {
	private windows = new Map<string, { start: number; count: number }>();
	constructor(private max = 10_000) {}

	/** Count one request for `key`; returns seconds to wait when over `limit`, else 0. */
	hit(key: string, limit: number, now = Date.now()): number {
		let w = this.windows.get(key);
		if (!w || now - w.start >= WINDOW_MS) {
			w = { start: now, count: 0 };
			this.windows.delete(key);
			this.windows.set(key, w);
			if (this.windows.size > this.max) this.prune(now);
		}
		w.count++;
		return w.count > limit ? Math.max(1, Math.ceil((w.start + WINDOW_MS - now) / 1000)) : 0;
	}

	private prune(now: number) {
		for (const [k, w] of this.windows) if (now - w.start >= WINDOW_MS) this.windows.delete(k);
		// Still too many live keys (a flood of distinct keys): drop the oldest.
		while (this.windows.size > this.max) this.windows.delete(this.windows.keys().next().value!);
	}

	reset() {
		this.windows.clear();
	}
}

export const memoryLimiter = new MemoryLimiter();

async function check(binding: RateLimitBinding | undefined, key: string, limit: number): Promise<number> {
	if (binding) {
		try {
			const { success } = await binding.limit({ key });
			return success ? 0 : WINDOW_MS / 1000;
		} catch {
			/* binding error: fall back to memory */
		}
	}
	return memoryLimiter.hit(key, limit);
}

function clientIp(c: Context<AppEnv>): string | null {
	return c.req.header('cf-connecting-ip') ?? null;
}

/** Messages from people without an account (ticket forms): a few a minute per address, on top of the limits above. */
export async function limitTickets(c: Context<AppEnv>): Promise<void> {
	const ip = clientIp(c);
	const wait = ip ? memoryLimiter.hit(`ticket:${ip}`, LIMITS.ticket) : 0;
	if (wait) throw new HttpError(429, 'too_many_requests', 'Too many messages. Wait a moment and try again.', wait);
}

/** Runs after `sessionMiddleware`, so the session id is known. */
export const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
	const path = new URL(c.req.url).pathname;
	if (EXEMPT_PATHS.has(path) || c.req.method === 'OPTIONS') return next();
	const session = c.get('session');
	const ip = clientIp(c);
	let wait = 0;
	if (SIGNIN_PATHS.has(path) && ip) wait = await check(c.env.RATE_LIMIT_SIGNIN, `signin:${ip}`, LIMITS.signin);
	if (!wait) {
		if (session) wait = await check(c.env.RATE_LIMIT_SESSION, `s:${session.id}`, LIMITS.session);
		else if (ip) wait = await check(c.env.RATE_LIMIT_IP, `ip:${ip}`, LIMITS.ip);
	}
	if (wait) return errorJson(c, 429, 'too_many_requests', 'Too many requests. Wait a moment and try again.', { retryAfter: wait });
	return next();
};
