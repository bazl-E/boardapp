import { env } from 'cloudflare:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomToken } from '../../src/crypto';
import { signIn } from '../helpers';
import {
	authorizeUrl,
	callTool,
	connect,
	cookieHeader,
	cookiesFrom,
	errCode,
	freshIp,
	mockGitHubAuth,
	ORIGIN,
	REDIRECT,
	register,
	registerClient,
	RESOURCE,
	rpc,
	send,
	token
} from './harness';

afterEach(() => vi.unstubAllGlobals());

describe('MCP OAuth: discovery', () => {
	it('publishes protected resource and authorization server metadata', async () => {
		const pr = await send('/.well-known/oauth-protected-resource/mcp');
		expect(pr.status).toBe(200);
		const prj = (await pr.json()) as { resource: string; authorization_servers: string[] };
		expect(prj.resource).toBe(RESOURCE);
		const as = await send('/.well-known/oauth-authorization-server');
		expect(as.status).toBe(200);
		const asj = (await as.json()) as Record<string, unknown>;
		expect(asj.code_challenge_methods_supported).toEqual(['S256']);
		expect(asj.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
		expect(asj.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
	});

	it('/mcp without a token answers 401 with WWW-Authenticate pointing at the resource metadata', async () => {
		const r = await rpc(null, 'tools/list');
		expect(r.status).toBe(401);
		expect(r.headers.get('www-authenticate')).toContain('resource_metadata=');
		expect(r.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');
	});

	it('a garbage bearer token is rejected', async () => {
		const r = await rpc('u:g:notreal', 'tools/list');
		expect(r.status).toBe(401);
	});
});

describe('MCP OAuth: happy path with the SDK client', () => {
	it('register, consent, GitHub, code exchange, then initialize, list and call tools', async () => {
		const c = await connect();
		expect(c.accessToken).toBeTruthy();
		const row = await env.DB.prepare('select * from mcp_grants where id = ?1').bind(c.grantId).first<Record<string, unknown>>();
		expect(row!.scopes).toBe('read,write');
		expect(String(row!.token_ciphertext)).not.toContain('gho_');
		expect(row!.oauth_grant_id).toBeTruthy();

		const client = new Client({ name: 'test', version: '1.0.0' });
		const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
			requestInit: { headers: { authorization: `Bearer ${c.accessToken}` } },
			fetch: (input, init) => send(String(input instanceof Request ? input.url : input), init as RequestInit)
		});
		await client.connect(transport);
		const tools = await client.listTools();
		const names = tools.tools.map((t) => t.name);
		expect(names).toContain('list_spaces');
		// A write connection: write tools with their annotations, no admin tools.
		expect(names).not.toContain('delete_item');
		const del = tools.tools.find((t) => t.name === 'delete_comment')!;
		expect(del.annotations?.destructiveHint).toBe(true);
		expect(tools.tools.find((t) => t.name === 'get_item')!.annotations?.readOnlyHint).toBe(true);
		const res = (await client.callTool({ name: 'list_saved_filters', arguments: {} })) as { isError?: boolean };
		expect(res.isError).toBeFalsy();
		await client.close();
	});
});

describe('MCP OAuth: authorization request checks', () => {
	async function signedIn() {
		const clientId = await registerClient();
		const { cookie } = await signIn('bob', 'gho_' + randomToken(4).replace(/[^a-z0-9]/gi, 'x'));
		return { clientId, cookie };
	}

	it('missing PKCE is rejected', async () => {
		const { clientId, cookie } = await signedIn();
		const r = await send(await authorizeUrl({ clientId, method: null }), { headers: { cookie } });
		expect(r.status).toBe(400);
		expect(r.headers.get('location')).toBeNull();
	});

	it('plain PKCE is rejected', async () => {
		const { clientId, cookie } = await signedIn();
		const r = await send(await authorizeUrl({ clientId, method: 'plain' }), { headers: { cookie } });
		expect([400, 302]).toContain(r.status);
		if (r.status === 302) expect(r.headers.get('location')).toContain('error=');
	});

	it('an unregistered redirect URI is rejected (no redirect to it)', async () => {
		const { clientId, cookie } = await signedIn();
		for (const bad of ['http://localhost:3333/other', 'https://evil.example/callback', REDIRECT + '/extra', REDIRECT + '?x=1']) {
			const r = await send(await authorizeUrl({ clientId, redirectUri: bad }), { headers: { cookie } });
			expect(r.status).toBe(400);
			expect(r.headers.get('location')).toBeNull();
		}
	});

	it('a resource other than /mcp is rejected', async () => {
		const { clientId, cookie } = await signedIn();
		const r = await send(await authorizeUrl({ clientId, resource: 'https://other.example/mcp' }), { headers: { cookie } });
		expect(r.status === 400 || (r.status === 302 && r.headers.get('location')!.includes('invalid_target'))).toBe(true);
	});

	it('consent without sign-in redirects to sign-in and back', async () => {
		const clientId = await registerClient();
		const r = await send(await authorizeUrl({ clientId }));
		expect(r.status).toBe(302);
		const loc = r.headers.get('location')!;
		expect(loc.startsWith('/api/auth/login?next=')).toBe(true);
		expect(decodeURIComponent(loc)).toContain('/oauth/authorize?');
	});

	it('the consent page shows client, redirect URI and scopes, and cannot be framed', async () => {
		const { clientId, cookie } = await signedIn();
		const r = await send(await authorizeUrl({ clientId }), { headers: { cookie } });
		expect(r.status).toBe(200);
		const html = await r.text();
		expect(html).toContain('Test AI');
		expect(html).toContain(REDIRECT);
		expect(html).toMatch(/value="read" checked/);
		expect(html).toMatch(/value="write" checked/);
		expect(html).toMatch(/value="admin">/);
		expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
		expect(r.headers.get('x-frame-options')).toBe('DENY');
	});

	it('the consent form without the CSRF token (or with a wrong one) is rejected', async () => {
		const { clientId, cookie } = await signedIn();
		const page = await send(await authorizeUrl({ clientId }), { headers: { cookie } });
		const jar = { session: cookie.split('=')[1]!, ...cookiesFrom(page) };
		for (const body of ['action=allow&scope=read', 'csrf=wrong&action=allow&scope=read']) {
			const r = await send('/oauth/authorize', { method: 'POST', headers: { cookie: cookieHeader(jar), 'content-type': 'application/x-www-form-urlencoded' }, body });
			expect(r.status).toBe(403);
			expect(r.headers.get('location')).toBeNull();
		}
		// Without the consent cookie (a cross-site post) too.
		const r = await send('/oauth/authorize', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: 'csrf=x&action=allow' });
		expect(r.status).toBe(403);
	});

	it('the GitHub account must be the signed-in person', async () => {
		const clientId = await registerClient();
		const { cookie } = await signIn('carol', 'gho_' + randomToken(4).replace(/[^a-z0-9]/gi, 'x'));
		mockGitHubAuth(999999999); // another GitHub user
		const page = await send(await authorizeUrl({ clientId }), { headers: { cookie } });
		const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())![1]!;
		const jar = { session: cookie.split('=')[1]!, ...cookiesFrom(page) };
		const post = await send('/oauth/authorize', { method: 'POST', headers: { cookie: cookieHeader(jar), 'content-type': 'application/x-www-form-urlencoded' }, body: `csrf=${encodeURIComponent(csrf)}&action=allow&scope=read&spacemode=all` });
		Object.assign(jar, cookiesFrom(post));
		const state = new URL(post.headers.get('location')!).searchParams.get('state')!;
		const cb = await send(`/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { cookie: cookieHeader(jar) } });
		expect(cb.status).toBe(403);
	});
});

describe('MCP OAuth: token endpoint', () => {
	it('a wrong PKCE verifier is rejected', async () => {
		const c = await connect();
		// connect() used its code; run a second authorization by hand for the wrong-verifier case.
		const page = await send(await authorizeUrl({ clientId: c.clientId, verifier: 'a'.repeat(50) }), { headers: { cookie: c.cookie } });
		const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())![1]!;
		const jar = { session: c.sessionSecret, ...cookiesFrom(page) };
		mockGitHubAuth(c.githubId);
		const post = await send('/oauth/authorize', { method: 'POST', headers: { cookie: cookieHeader(jar), 'content-type': 'application/x-www-form-urlencoded' }, body: `csrf=${encodeURIComponent(csrf)}&action=allow&scope=read&spacemode=all` });
		Object.assign(jar, cookiesFrom(post));
		const state = new URL(post.headers.get('location')!).searchParams.get('state')!;
		const cb = await send(`/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { cookie: cookieHeader(jar) } });
		const code = new URL(cb.headers.get('location')!).searchParams.get('code')!;
		const bad = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: c.clientId, code_verifier: 'b'.repeat(50), resource: RESOURCE });
		expect(bad.status).toBe(400);
		expect(((await bad.json()) as { error: string }).error).toBe('invalid_grant');
	});

	it('an authorization code cannot be used twice', async () => {
		const c = await connect();
		const verifier = 'c'.repeat(50);
		const page = await send(await authorizeUrl({ clientId: c.clientId, verifier }), { headers: { cookie: c.cookie } });
		const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())![1]!;
		const jar = { session: c.sessionSecret, ...cookiesFrom(page) };
		mockGitHubAuth(c.githubId);
		const post = await send('/oauth/authorize', { method: 'POST', headers: { cookie: cookieHeader(jar), 'content-type': 'application/x-www-form-urlencoded' }, body: `csrf=${encodeURIComponent(csrf)}&action=allow&scope=read&spacemode=all` });
		Object.assign(jar, cookiesFrom(post));
		const state = new URL(post.headers.get('location')!).searchParams.get('state')!;
		const cb = await send(`/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { cookie: cookieHeader(jar) } });
		const code = new URL(cb.headers.get('location')!).searchParams.get('code')!;
		const params = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: c.clientId, code_verifier: verifier, resource: RESOURCE };
		expect((await token(params)).status).toBe(200);
		const again = await token(params);
		expect(again.status).toBe(400);
	});

	it('an expired or unknown authorization code is rejected', async () => {
		const c = await connect();
		const r = await token({ grant_type: 'authorization_code', code: `${c.userId}:nogrant:${'x'.repeat(32)}`, redirect_uri: REDIRECT, client_id: c.clientId, code_verifier: 'v'.repeat(50) });
		expect(r.status).toBe(400);
	});

	it('refresh rotates; reusing an old refresh token revokes the whole grant', async () => {
		const c = await connect();
		const r1 = await token({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId });
		expect(r1.status).toBe(200);
		const t1 = (await r1.json()) as { access_token: string; refresh_token: string };
		expect(t1.refresh_token).not.toBe(c.refreshToken);
		expect(errCode(await callTool(t1.access_token, 'list_saved_filters'))).toBe('ok');
		const reuse = await token({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId });
		expect(reuse.status).toBe(400);
		const row = await env.DB.prepare('select revoked_at from mcp_grants where id = ?1').bind(c.grantId).first<{ revoked_at: string | null }>();
		expect(row!.revoked_at).toBeTruthy();
		// Every token of the grant is now dead: the new access token and the new refresh token.
		expect((await rpc(t1.access_token, 'tools/list')).status).toBe(401);
		expect((await token({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: c.clientId })).status).toBe(400);
	});

	it('a token for another resource cannot be obtained, and tokens only work on /mcp', async () => {
		const c = await connect();
		const r = await token({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId, resource: 'https://other.example/mcp' });
		expect(r.status).toBe(400);
		// The MCP access token is not an app session: the app API refuses it.
		const api = await send('/api/me', { headers: { authorization: `Bearer ${c.accessToken}` } });
		expect(api.status).toBe(401);
	});

	it('an expired access token is rejected', async () => {
		const c = await connect();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.now() + 3601_000);
		try {
			expect((await rpc(c.accessToken, 'tools/list')).status).toBe(401);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('MCP OAuth: registration', () => {
	it('rejects redirect URIs that are not https or localhost http', async () => {
		for (const uris of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://ok.example/cb', 'http://192.168.1.4/cb'], ['https://x.example/cb#frag']]) {
			const r = await register(uris);
			expect(r.status).toBe(400);
		}
		expect((await register(['https://ok.example/cb'])).status).toBe(201);
		expect((await register(['http://127.0.0.1:9000/cb'])).status).toBe(201);
	});

	it('is rate limited per IP', async () => {
		const ip = freshIp();
		const statuses: number[] = [];
		for (let i = 0; i < 12; i++) statuses.push((await register([REDIRECT], ip)).status);
		expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
		expect(statuses[11]).toBe(429);
		// Another IP is not affected.
		expect((await register([REDIRECT], freshIp())).status).toBe(201);
	});

	it('the token endpoint is rate limited per IP', async () => {
		const ip = freshIp();
		let last = 0;
		for (let i = 0; i < 62; i++) last = (await token({ grant_type: 'refresh_token', refresh_token: 'a:b:c', client_id: 'x' }, ip)).status;
		expect(last).toBe(429);
	});
});
