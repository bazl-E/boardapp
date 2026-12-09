import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { app } from '../src/index';

/**
 * Production behaviour: the test pool runs with DEV_MODE=1 (vitest.config.ts), so these requests drop it
 * and use an https workers.dev origin, as the deployed Worker sees them (replica/deploy.md).
 */
const PROD_ORIGIN = 'https://boardapp.example.workers.dev';
const prodEnv = () => {
	const e = { ...env, APP_URL: PROD_ORIGIN } as typeof env;
	delete (e as { DEV_MODE?: string }).DEV_MODE;
	return e;
};
async function prod(path: string, init?: RequestInit): Promise<Response> {
	const ctx = createExecutionContext();
	const res = await app.fetch(new Request(PROD_ORIGIN + path, init), prodEnv(), ctx);
	await waitOnExecutionContext(ctx);
	return res;
}

describe('production (DEV_MODE unset)', () => {
	it('/api/health does not report dev, so the /dev/smoke page stays locked', async () => {
		const res = await prod('/api/health');
		expect(res.status).toBe(200);
		const body = (await res.json()) as Record<string, unknown>;
		expect(body).toMatchObject({ ok: true, service: 'boardapp' });
		expect(body).not.toHaveProperty('dev');
	});

	it('with DEV_MODE=1 health does report dev (the only DEV_MODE switch in the Worker)', async () => {
		const ctx = createExecutionContext();
		const res = await app.fetch(new Request('http://localhost/api/health'), { ...env, DEV_MODE: '1' }, ctx);
		expect(await res.json()).toMatchObject({ dev: true });
	});

	it('the plain dev session cookie is ignored on https; only __Host-session counts', async () => {
		const res = await prod('/api/me', { headers: { cookie: 'session=anything' } });
		expect(res.status).toBe(401);
	});

	it('sign-in sets a Secure state cookie and sends the https callback to GitHub', async () => {
		const res = await prod('/api/auth/login', { redirect: 'manual' });
		expect(res.status).toBe(302);
		const loc = new URL(res.headers.get('location')!);
		expect(loc.searchParams.get('redirect_uri')).toBe(`${PROD_ORIGIN}/api/auth/callback`);
		const cookie = res.headers.get('set-cookie') ?? '';
		expect(cookie).toMatch(/;\s*Secure/i);
		expect(cookie).toMatch(/HttpOnly/i);
	});

	it('API responses carry HSTS, the API CSP and the common headers over https', async () => {
		for (const path of ['/api/health', '/api/me', '/api/nope']) {
			const res = await prod(path);
			expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
			expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
			expect(res.headers.get('x-frame-options')).toBe('DENY');
			expect(res.headers.get('x-content-type-options')).toBe('nosniff');
			expect(res.headers.get('referrer-policy')).toBe('no-referrer');
		}
	});
});
