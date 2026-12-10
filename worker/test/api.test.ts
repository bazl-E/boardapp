import { createExecutionContext, env } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { decryptString, encryptString } from '../src/crypto';

const call = (path: string, init?: RequestInit) => (exports as { default: Fetcher }).default.fetch(`http://localhost${path}`, init);

describe('api', () => {
	it('GET /api/health returns ok', async () => {
		const res = await call('/api/health');
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ ok: true });
	});

	it('unknown /api/x returns 404 JSON', async () => {
		const res = await call('/api/x');
		expect(res.status).toBe(404);
		expect(res.headers.get('content-type')).toContain('application/json');
		expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
	});

	it('contract routes need a session and the CSRF header', async () => {
		expect((await call('/api/spaces')).status).toBe(401);
		expect((await call('/api/auth/logout', { method: 'POST' })).status).toBe(403);
		const login = await call('/api/auth/login', { redirect: 'manual' });
		expect(login.status).toBe(302);
	});

	it('D1 migration is applied', async () => {
		const r = await env.DB.prepare("select count(*) as n from sqlite_master where type = 'table' and name = 'sessions'").first<{ n: number }>();
		expect(r?.n).toBe(1);
	});

	it('token encryption round-trips', async () => {
		const ct = await encryptString('gho_secret', env.SESSION_KEY);
		expect(ct).not.toContain('gho_secret');
		expect(await decryptString(ct, env.SESSION_KEY)).toBe('gho_secret');
	});
});

describe('REV-11: security headers', () => {
	it('API answers (including errors) carry CSP, frame, referrer, nosniff and permissions headers', async () => {
		const { call } = await import('./helpers');
		for (const path of ['/api/health', '/api/me', '/api/nope']) {
			const res = await call(path);
			expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
			expect(res.headers.get('x-frame-options')).toBe('DENY');
			expect(res.headers.get('referrer-policy')).toBe('no-referrer');
			expect(res.headers.get('x-content-type-options')).toBe('nosniff');
			expect(res.headers.get('permissions-policy')).toContain('camera=()');
		}
	});

	it('a page through the Worker is always whole: a revisit never gets a 304 whose policy would block the inline script', async () => {
		const { app } = await import('../src/index');
		const page = '<!doctype html><html><head><script>boot()</script></head><body></body></html>';
		const seen: (string | null)[] = [];
		const assets = {
			fetch: async (r: Request) => {
				seen.push(r.headers.get('if-none-match'));
				return r.headers.get('if-none-match') ? new Response(null, { status: 304, headers: { etag: '"a"' } }) : new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"a"' } });
			}
		};
		const e = { ...env, ASSETS: assets } as unknown as typeof env;
		for (const path of ['/gh/acme/web', '/s/APP/item/4', '/browse/APP-4']) {
			const res = await app.fetch(new Request(`http://localhost${path}`, { headers: { 'if-none-match': '"a"' } }), e, createExecutionContext());
			expect(res.status, path).toBe(200);
			expect(res.headers.get('content-security-policy'), path).toMatch(/script-src 'self' 'sha256-/);
		}
		expect(seen.every((v) => v === null)).toBe(true);
		// Any 304 that does reach the policy keeps the cached page's policy (none is set on it).
		const { securityHeaders } = await import('../src/headers');
		const { Hono } = await import('hono');
		const h = new Hono();
		h.use('*', securityHeaders as never);
		h.get('/x', () => new Response(null, { status: 304 }));
		const res304 = await h.fetch(new Request('http://localhost/x'));
		expect(res304.status).toBe(304);
		expect(res304.headers.get('content-security-policy')).toBeNull();
	});

	it('pages through the Worker get the app policy with hashes for inline scripts and GitHub image hosts', async () => {
		const { appCsp, inlineScriptHashes } = await import('../src/headers');
		const hashes = await inlineScriptHashes('<script>boot()</script><script src="/a.js"></script>');
		expect(hashes).toHaveLength(1);
		const csp = appCsp(hashes);
		expect(csp).toContain(`script-src 'self' '${hashes[0]}'`);
		expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
		expect(csp).toContain('https://avatars.githubusercontent.com');
		expect(csp).toContain('https://private-user-images.githubusercontent.com');
		expect(csp).toContain("frame-ancestors 'none'");
	});
});
