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
