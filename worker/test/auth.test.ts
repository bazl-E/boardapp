import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256B64url } from '../src/crypto';
import { safeNext } from '../src/handlers/auth';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

function cookieValue(res: Response, name: string): string | null {
	for (const c of res.headers.getSetCookie()) {
		const [kv] = c.split(';');
		const i = kv!.indexOf('=');
		if (kv!.slice(0, i) === name) return kv!.slice(i + 1);
	}
	return null;
}

describe('auth', () => {
	it('login redirects to GitHub with state and an S256 PKCE challenge', async () => {
		const res = await call('/api/auth/login?next=/s/APP');
		expect(res.status).toBe(302);
		const loc = new URL(res.headers.get('location')!);
		expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
		expect(loc.searchParams.get('scope')).toBe('repo project read:org read:user');
		expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
		expect(loc.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(loc.searchParams.get('redirect_uri')).toBe('http://localhost/api/auth/callback');
		expect(cookieValue(res, 'oauth')).toBeTruthy();
		const setCookie = res.headers.getSetCookie().join('\n');
		expect(setCookie).toMatch(/HttpOnly/i);
		expect(setCookie).toMatch(/SameSite=Lax/i);
	});

	it('callback rejects a wrong state and a missing cookie', async () => {
		const login = await call('/api/auth/login');
		const oauth = cookieValue(login, 'oauth')!;
		// Each goes back to the sign-in page with a code it explains, and no session is made.
		for (const res of [
			await call('/api/auth/callback?code=c&state=wrong', { cookie: `oauth=${oauth}` }),
			await call('/api/auth/callback?code=c&state=x'),
			await call('/api/auth/callback?code=c&state=x', { cookie: `oauth=${oauth.slice(0, -4)}AAAA` })
		]) {
			expect(res.status).toBe(302);
			expect(res.headers.get('location')).toBe('/?error=state_expired');
			expect(cookieValue(res, 'session')).toBeFalsy();
		}
	});

	it('a code GitHub refuses (for example a wrong client secret) goes back to sign-in, not to an error body', async () => {
		const login = await call('/api/auth/login');
		const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
		const oauth = cookieValue(login, 'oauth')!;
		mockGitHub().on('POST', /^github\.com\/login\/oauth\/access_token/, { error: 'incorrect_client_credentials' });
		const res = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie: `oauth=${oauth}` });
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('/?error=exchange_failed');
		expect(cookieValue(res, 'session')).toBeFalsy();
	});

	it('callback exchanges the code with the PKCE verifier, creates a session, and the cookie round-trips', async () => {
		const login = await call('/api/auth/login?next=/s/APP/board');
		const loc = new URL(login.headers.get('location')!);
		const state = loc.searchParams.get('state')!;
		const challenge = loc.searchParams.get('code_challenge')!;
		const oauth = cookieValue(login, 'oauth')!;

		const gh = mockGitHub()
			.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: 'gho_new', scope: 'repo,project,read:org', token_type: 'bearer' })
			.on('GET', '/user', { id: 4242, login: 'bob', name: 'Bob', avatar_url: null })
			.on('GET', '/user/orgs', [{ login: 'acme', avatar_url: null }]);

		const res = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie: `oauth=${oauth}` });
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('/s/APP/board');
		const exchange = gh.calls[0] as { body: { code_verifier: string; code: string; client_secret: string } };
		expect(exchange.body.code).toBe('abc');
		expect(await sha256B64url(exchange.body.code_verifier)).toBe(challenge);
		expect(exchange.body.client_secret).toBe('test');

		const secret = cookieValue(res, 'session');
		expect(secret).toBeTruthy();
		const row = await env.DB.prepare("select s.id, s.token_ciphertext from sessions s join users u on u.id = s.user_id where u.login = 'bob'").first<{
			id: string;
			token_ciphertext: string;
		}>();
		expect(row!.token_ciphertext).not.toContain('gho_new');
		expect(row!.id).not.toBe(secret);

		const me = await call('/api/me', { cookie: `session=${secret}` });
		expect(me.status).toBe(200);
		const body = (await me.json()) as { user: { login: string }; scopes: string[]; orgs: { login: string }[] };
		expect(body.user.login).toBe('bob');
		expect(body.scopes).toEqual(['repo', 'project', 'read:org']);
		expect(body.orgs[0]!.login).toBe('acme');
		const auth = gh.calls.at(-1) as { url: string };
		expect(auth.url).toContain('/user/orgs');

		const out = await call('/api/auth/logout', { method: 'POST', cookie: `session=${secret}` });
		expect(out.status).toBe(204);
		expect((await call('/api/me', { cookie: `session=${secret}` })).status).toBe(401);
	});

	it('REV-33: cancelling on GitHub goes back to the sign-in screen, not a JSON error', async () => {
		const res = await call('/api/auth/callback?error=access_denied&error_description=x&state=s');
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('/?error=access_denied');
	});

	it('callback with a GitHub error does not create a session', async () => {
		const login = await call('/api/auth/login');
		const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
		mockGitHub().on('POST', /^github\.com\/login\/oauth\/access_token/, { error: 'bad_verification_code' });
		const res = await call(`/api/auth/callback?code=x&state=${state}`, { cookie: `oauth=${cookieValue(login, 'oauth')}` });
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('/?error=exchange_failed');
		expect(res.headers.getSetCookie().some((c) => c.startsWith('session='))).toBe(false);
	});

	it('next only allows same-origin paths', () => {
		expect(safeNext('https://evil.example')).toBe('/spaces');
		expect(safeNext('//evil.example')).toBe('/spaces');
		expect(safeNext('/s/APP')).toBe('/s/APP');
		expect(safeNext(undefined)).toBe('/spaces');
		// REV-06: tab, newline and backslash tricks that browsers turn into //evil.example
		expect(safeNext('/\t/evil.example/login')).toBe('/spaces');
		expect(safeNext('/\n/evil.example')).toBe('/spaces');
		expect(safeNext('/\\evil.example')).toBe('/spaces');
		expect(safeNext('/s/APP/board?x=1#top')).toBe('/s/APP/board?x=1#top');
	});

	it('mutating routes require X-Boardapp: 1', async () => {
		const { cookie } = await signIn();
		const res = await call('/api/auth/logout', { method: 'POST', cookie, csrf: false });
		expect(res.status).toBe(403);
		expect(((await res.json()) as { error: { code: string } }).error.code).toBe('csrf');
		const res2 = await call('/api/spaces/x/config', { method: 'PATCH', cookie, csrf: false, body: '{}' });
		expect(res2.status).toBe(403);
	});

	it('refreshes an expiring token', async () => {
		const { cookie, userId } = await signIn('carol', 'gho_old');
		const { encryptString } = await import('../src/crypto');
		await env.DB.prepare('update sessions set refresh_ciphertext = ?1, token_expires_at = ?2 where user_id = ?3')
			.bind(await encryptString('ghr_refresh', env.SESSION_KEY), new Date(Date.now() + 60_000).toISOString(), userId)
			.run();
		const gh = mockGitHub()
			.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: 'gho_fresh', refresh_token: 'ghr_next', expires_in: 28800, scope: '' })
			.on('GET', '/user/orgs', []);
		const res = await call('/api/me', { cookie });
		expect(res.status).toBe(200);
		expect((gh.calls[0] as { body: { grant_type: string } }).body.grant_type).toBe('refresh_token');
		const row = await env.DB.prepare('select token_expires_at from sessions where user_id = ?1').bind(userId).first<{ token_expires_at: string }>();
		expect(Date.parse(row!.token_expires_at)).toBeGreaterThan(Date.now() + 3600_000);
	});

	it('REV-05: parallel requests share one refresh; the losers pick up the new token instead of signing out', async () => {
		const { cookie, userId } = await signIn('dora', 'gho_old');
		const { encryptString } = await import('../src/crypto');
		await env.DB.prepare('update sessions set refresh_ciphertext = ?1, token_expires_at = ?2 where user_id = ?3')
			.bind(await encryptString('ghr_once', env.SESSION_KEY), new Date(Date.now() - 60_000).toISOString(), userId)
			.run();
		const gh = mockGitHub()
			// Single use: the first exchange wins, every later one is refused.
			.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: 'gho_fresh', refresh_token: 'ghr_next', expires_in: 28800, scope: '' }, { error: 'bad_refresh_token' })
			.on('GET', '/user/orgs', []);
		const tokens: string[] = [];
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(input as RequestInfo, init);
			if (req.url.includes('/user/orgs')) tokens.push(req.headers.get('authorization') ?? '');
			return inner(input, init);
		});
		const res = await Promise.all([1, 2, 3].map(() => call('/api/me', { cookie })));
		expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
		expect(tokens.every((t) => t.endsWith('gho_fresh'))).toBe(true);
	});

	it('REV-05: a refresh GitHub really refuses still signs the user out', async () => {
		const { cookie, userId } = await signIn('ed', 'gho_old');
		const { encryptString } = await import('../src/crypto');
		await env.DB.prepare('update sessions set refresh_ciphertext = ?1, token_expires_at = ?2 where user_id = ?3')
			.bind(await encryptString('ghr_dead', env.SESSION_KEY), new Date(Date.now() - 60_000).toISOString(), userId)
			.run();
		mockGitHub().on('POST', /^github\.com\/login\/oauth\/access_token/, { error: 'bad_refresh_token' });
		expect((await call('/api/me', { cookie })).status).toBe(401);
	}, 10_000);
});
