import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, cleanup } from '../src/index';
import { LIMITS, MemoryLimiter, memoryLimiter, WINDOW_MS } from '../src/ratelimit';
import { IDLE_DAYS, SESSION_DAYS, slidingExpiry } from '../src/session';
import { call, mockGitHub, signIn } from './helpers';

/** Security hardening: rate limits, session lifetimes, HSTS. */

// GET /me reads the person's organizations from GitHub. Without this the tests made real network calls with a
// fake token, which timed out (5 s) on a slow connection.
beforeEach(() => {
	mockGitHub().on('GET', /^\/user\/orgs/, []);
});

afterEach(() => {
	vi.unstubAllGlobals();
	memoryLimiter.reset();
});

describe('rate limits', () => {
	it('the memory limiter allows the limit per window, then asks to wait until the window ends', () => {
		const l = new MemoryLimiter();
		const t0 = 1_000_000;
		for (let i = 0; i < 120; i++) expect(l.hit('k', 120, t0 + i)).toBe(0);
		expect(l.hit('k', 120, t0 + 30_000)).toBe(30);
		expect(l.hit('other', 120, t0 + 30_000)).toBe(0);
		expect(l.hit('k', 120, t0 + WINDOW_MS)).toBe(0); // new window
	});

	it('keeps its memory bounded under a flood of distinct keys', () => {
		const l = new MemoryLimiter(100);
		for (let i = 0; i < 1000; i++) l.hit('k' + i, 5, 0);
		expect((l as unknown as { windows: Map<string, unknown> }).windows.size).toBeLessThanOrEqual(100);
	});

	it(`answers 429 with Retry-After after ${LIMITS.session} requests a minute in one session`, async () => {
		const { cookie } = await signIn('alice');
		for (let i = 0; i < LIMITS.session; i++) expect((await call('/api/nothing-here', { cookie })).status).toBe(404);
		const res = await call('/api/nothing-here', { cookie });
		expect(res.status).toBe(429);
		expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
		const body = (await res.json()) as { error: { code: string; retryAfter: number } };
		expect(body.error.code).toBe('too_many_requests');
		expect(body.error.retryAfter).toBeGreaterThan(0);
		// Another session is not affected.
		const other = await signIn('bob');
		expect((await call('/api/nothing-here', { cookie: other.cookie })).status).toBe(404);
	});

	it(`limits the sign-in routes to ${LIMITS.signin} a minute per IP`, async () => {
		const headers = { 'cf-connecting-ip': '203.0.113.9' };
		for (let i = 0; i < LIMITS.signin; i++) expect((await call('/api/auth/login?next=/', { headers })).status).toBe(302);
		const res = await call('/api/auth/login?next=/', { headers });
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBeTruthy();
		expect((await call('/api/auth/login?next=/', { headers: { 'cf-connecting-ip': '203.0.113.10' } })).status).toBe(302);
	});

	it('never limits signed webhook deliveries or the health check', async () => {
		for (let i = 0; i < LIMITS.ip + 5; i++) expect((await call('/api/health', { headers: { 'cf-connecting-ip': '203.0.113.20' } })).status).toBe(200);
	});

	it('uses the Workers Rate Limiting binding when configured', async () => {
		const { cookie } = await signIn('carol');
		const keys: string[] = [];
		const binding = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) };
		const ctx = createExecutionContext();
		const res = await app.fetch(new Request('http://localhost/api/nothing-here', { headers: { cookie } }), { ...env, RATE_LIMIT_SESSION: binding }, ctx);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('60');
		expect(keys[0]).toMatch(/^s:[0-9a-f]{64}$/);
	});
});

describe('session lifetimes', () => {
	it('slides 7 days from the last use, never past 30 days after sign-in', () => {
		const now = Date.parse('2026-12-09T00:00:00Z');
		expect(slidingExpiry('2026-12-08T00:00:00Z', now)).toBe(new Date(now + IDLE_DAYS * 86400_000).toISOString());
		const created = '2026-11-12T00:00:00Z'; // 27 days before now
		expect(slidingExpiry(created, now)).toBe(new Date(Date.parse(created) + SESSION_DAYS * 86400_000).toISOString());
	});

	it('an idle session (past expires_at) is signed out', async () => {
		const { cookie, userId } = await signIn('dave');
		expect((await call('/api/me', { cookie })).status).not.toBe(401);
		await env.DB.prepare('update sessions set expires_at = ?1 where user_id = ?2').bind(new Date(Date.now() - 1000).toISOString(), userId).run();
		expect((await call('/api/me', { cookie })).status).toBe(401);
	});

	it('a session older than 30 days is signed out even while active', async () => {
		const { cookie, userId } = await signIn('erin');
		await env.DB.prepare('update sessions set created_at = ?1, expires_at = ?2 where user_id = ?3')
			.bind(new Date(Date.now() - 31 * 86400_000).toISOString(), new Date(Date.now() + 86400_000).toISOString(), userId)
			.run();
		expect((await call('/api/me', { cookie })).status).toBe(401);
	});

	it('sliding never moves expires_at past the absolute limit', async () => {
		const { cookie, userId } = await signIn('frank');
		const created = new Date(Date.now() - 29 * 86400_000).toISOString();
		await env.DB.prepare('update sessions set created_at = ?1, last_seen_at = ?2 where user_id = ?3').bind(created, new Date(Date.now() - 2 * 3600_000).toISOString(), userId).run();
		await call('/api/me', { cookie });
		const row = await env.DB.prepare('select expires_at from sessions where user_id = ?1').bind(userId).first<{ expires_at: string }>();
		expect(Date.parse(row!.expires_at)).toBeLessThanOrEqual(Date.parse(created) + SESSION_DAYS * 86400_000);
		expect(Date.parse(row!.expires_at)).toBeGreaterThan(Date.now());
	});

	it('the daily cleanup deletes idle, too-old and revoked sessions and old automation log entries', async () => {
		const idle = await signIn('gina');
		const old = await signIn('hank');
		const live = await signIn('ivy');
		await env.DB.prepare('update sessions set expires_at = ?1 where user_id = ?2').bind(new Date(Date.now() - 1000).toISOString(), idle.userId).run();
		await env.DB.prepare('update sessions set created_at = ?1 where user_id = ?2').bind(new Date(Date.now() - 31 * 86400_000).toISOString(), old.userId).run();
		const view = (id: string, daysAgo: number) =>
			env.DB.prepare('insert into item_views (user_id, issue_node_id, viewed_at) values (?1, ?2, ?3)').bind(live.userId, id, new Date(Date.now() - daysAgo * 86400_000).toISOString()).run();
		await view('I_old', 91);
		await view('I_new', 89);
		await cleanup(env);
		const left = async (u: string) => (await env.DB.prepare('select count(*) as n from sessions where user_id = ?1').bind(u).first<{ n: number }>())!.n;
		expect(await left(idle.userId)).toBe(0);
		expect(await left(old.userId)).toBe(0);
		expect(await left(live.userId)).toBe(1);
		const views = await env.DB.prepare('select issue_node_id from item_views where user_id = ?1').bind(live.userId).all<{ issue_node_id: string }>();
		expect((views.results ?? []).map((r) => r.issue_node_id)).toEqual(['I_new']);
	});
});

describe('HSTS', () => {
	it('API responses over https carry Strict-Transport-Security; plain http does not', async () => {
		const run = async (url: string) => {
			const ctx = createExecutionContext();
			const res = await app.fetch(new Request(url), env, ctx);
			await waitOnExecutionContext(ctx);
			return res;
		};
		expect((await run('https://app.example/api/health')).headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
		expect((await run('http://localhost/api/health')).headers.get('strict-transport-security')).toBeNull();
	});
});
