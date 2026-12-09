import { env } from 'cloudflare:test';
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
