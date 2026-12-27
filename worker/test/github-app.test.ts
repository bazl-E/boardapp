import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptString } from '../src/crypto';
import type { Env } from '../src/env';
import { GitHubError, errorFromGraphQL } from '../src/github';
import { clientFor, githubAppOn, installUrl } from '../src/github-app';
import { call, json, KNOWN_TOKENS, mockGitHub, signIn } from './helpers';
import { connect, cookiesFrom } from './mcp/harness';

// Signing in through the optional GitHub App (chosen repositories only). GitHub itself is mocked: what a real app's
// token can do on GitHub is not proven here.
const e = env as unknown as Env;
const on = () => Object.assign(e, { GITHUB_APP_CLIENT_ID: 'Iv1.app', GITHUB_APP_CLIENT_SECRET: 'app-secret', GITHUB_APP_SLUG: 'boardapp-test' });
for (const t of ['ghu_app', 'ghr_app', 'ghu_next', 'ghr_next']) KNOWN_TOKENS.add(t);
afterEach(() => {
	vi.unstubAllGlobals();
	delete e.GITHUB_APP_CLIENT_ID;
	delete e.GITHUB_APP_CLIENT_SECRET;
	delete e.GITHUB_APP_SLUG;
});

async function appSignIn(login = 'gail', id = 7001) {
	const start = await call('/api/auth/login?via=app&next=/spaces');
	const loc = new URL(start.headers.get('location')!);
	const gh = mockGitHub()
		.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: 'ghu_app', refresh_token: 'ghr_app', expires_in: 28800, scope: '', token_type: 'bearer' })
		.on('GET', '/user', { id, login, name: null, avatar_url: null })
		.on('GET', '/user/orgs', []);
	const res = await call(`/api/auth/callback?code=abc&state=${loc.searchParams.get('state')}`, { cookie: `oauth=${encodeURIComponent(cookiesFrom(start).oauth!)}` });
	return { loc, gh, res, cookie: `session=${cookiesFrom(res).session}` };
}

describe('GitHub App sign-in', () => {
	it('is off until all three settings are there, and never falls back to the wider sign-in', async () => {
		expect(await (await call('/api/auth/options')).json()).toEqual({ chooseRepos: false });
		expect((await call('/api/auth/login?via=app')).headers.get('location')).toBe('/?error=app_unavailable');
		on();
		delete e.GITHUB_APP_SLUG;
		expect(githubAppOn(e)).toBe(false);
		expect(clientFor(e, 'app')).toBeNull();
		on();
		expect(await (await call('/api/auth/options')).json()).toEqual({ chooseRepos: true });
		expect(installUrl(e)).toBe('https://github.com/apps/boardapp-test/installations/new');
		// The usual sign-in is untouched.
		const usual = new URL((await call('/api/auth/login')).headers.get('location')!);
		expect(usual.searchParams.get('client_id')).toBe(e.GITHUB_CLIENT_ID);
		expect(usual.searchParams.get('scope')).toBe('repo project read:org read:user');
	});

	it('uses the app for the code, keeps that on the session, and refreshes and withdraws with the same app', async () => {
		on();
		const { loc, gh, res, cookie } = await appSignIn();
		expect(loc.searchParams.get('client_id')).toBe('Iv1.app');
		expect(loc.searchParams.has('scope')).toBe(false);
		expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
		expect(res.headers.get('location')).toBe('/spaces');
		expect((gh.calls[0] as { body: Record<string, string> }).body).toMatchObject({ client_id: 'Iv1.app', client_secret: 'app-secret' });
		const me = (await (await call('/api/me', { cookie })).json()) as { access: unknown };
		expect(me.access).toEqual({ chosenRepos: true, installUrl: 'https://github.com/apps/boardapp-test/installations/new' });

		await env.DB.prepare("update sessions set token_expires_at = ?1 where via = 'app'").bind(new Date(Date.now() + 1000).toISOString()).run();
		const gh2 = mockGitHub()
			.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: 'ghu_next', refresh_token: 'ghr_next', expires_in: 28800, scope: '' })
			.on('GET', '/user/orgs', [])
			.on('DELETE', /^\/applications\/Iv1\.app\/grant/, new Response(null, { status: 204 }));
		expect((await call('/api/me', { cookie })).status).toBe(200);
		expect((gh2.calls[0] as { body: Record<string, string> }).body).toMatchObject({ client_id: 'Iv1.app', grant_type: 'refresh_token' });
		expect((await call('/api/me', { method: 'DELETE', cookie, body: json({ confirm: true }) })).status).toBe(204);
		expect(gh2.calls.some((x) => (x as { url?: string }).url?.includes('/applications/Iv1.app/grant'))).toBe(true);
	});

	it('deleting the account withdraws both apps when both were used', async () => {
		on();
		const { cookie, userId } = await signIn('hugo');
		await env.DB.prepare("insert into sessions (id, user_id, token_ciphertext, scopes, expires_at, via) values ('s-app', ?1, ?2, '', ?3, 'app')")
			.bind(userId, await encryptString('ghu_app', env.SESSION_KEY), new Date(Date.now() + 86400_000).toISOString())
			.run();
		const gh = mockGitHub().on('DELETE', /^\/applications\/[^/]+\/grant/, new Response(null, { status: 204 }));
		expect((await call('/api/me', { method: 'DELETE', cookie, body: json({ confirm: true }) })).status).toBe(204);
		const urls = gh.calls.map((x) => (x as { url?: string }).url ?? '').filter((u) => u.includes('/grant'));
		expect(urls.map((u) => u.split('/applications/')[1])).toEqual([`${e.GITHUB_CLIENT_ID}/grant`, 'Iv1.app/grant']);
	});

	it('a session of the app ends when the app is taken away, without touching the others', async () => {
		on();
		const { cookie } = await appSignIn('ivy', 7002);
		await env.DB.prepare("update sessions set token_expires_at = ?1 where via = 'app'").bind(new Date(Date.now() - 1000).toISOString()).run();
		delete e.GITHUB_APP_SLUG;
		mockGitHub().on('GET', '/user/orgs', []);
		expect((await call('/api/me', { cookie })).status).toBe(401);
		const usual = await signIn('jo');
		const me = (await (await call('/api/me', { cookie: usual.cookie })).json()) as { access: unknown };
		expect(me.access).toEqual({ chosenRepos: false, installUrl: null });
	});

	it('an assistant connected from such a session gets the same limited access', async () => {
		on();
		const usual = await connect();
		expect(await env.DB.prepare('select via from mcp_grants where id = ?1').bind(usual.grantId).first()).toEqual({ via: 'oauth' });
		const limited = await connect({ via: 'app' });
		expect(await env.DB.prepare('select via from mcp_grants where id = ?1').bind(limited.grantId).first()).toEqual({ via: 'app' });
	});

	it("GitHub's refusal outside the chosen repositories says what to do", () => {
		const err = errorFromGraphQL([{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }]);
		expect(err).toBeInstanceOf(GitHubError);
		expect(err.message).toContain('Change them on the Account page');
		expect(errorFromGraphQL([{ type: 'FORBIDDEN', message: 'Must have admin rights' }]).message).toBe('Must have admin rights');
	});
});
