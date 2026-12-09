import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { routes, type RouteKey } from '@boardapp/shared/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptString, randomToken, sha256Hex } from '../src/crypto';
import { app } from '../src/index';
import { memoryLimiter } from '../src/ratelimit';
import { seedSpace } from './fixtures';
import { KNOWN_TOKENS, assertNoTokenLeak, call, json, mockGitHub } from './helpers';

/**
 * Token safety: the GitHub access and refresh tokens never leave the Worker, sessions are HttpOnly cookies
 * whose server-side row is the only authority, and webhooks need a valid signature.
 * (helpers.call additionally scans every response of the whole suite for the test tokens.)
 */

const ACCESS = 'gho_FAKE_access_token_9f3c1d';
const REFRESH = 'ghr_FAKE_refresh_token_77ab20';
KNOWN_TOKENS.add(ACCESS);
KNOWN_TOKENS.add(REFRESH);

afterEach(() => vi.unstubAllGlobals());

/** A session whose stored tokens are the fake ones above (refresh token included, not due for refresh). */
async function signInWithRefresh(login: string): Promise<{ cookie: string; secret: string; id: string }> {
	const userId = crypto.randomUUID();
	await env.DB.prepare('insert into users (id, github_id, login) values (?1, ?2, ?3)').bind(userId, Math.floor(Math.random() * 1e9), login).run();
	const secret = randomToken();
	const id = await sha256Hex(secret);
	await env.DB.prepare(
		'insert into sessions (id, user_id, token_ciphertext, refresh_ciphertext, token_expires_at, scopes, expires_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
	)
		.bind(
			id,
			userId,
			await encryptString(ACCESS, env.SESSION_KEY),
			await encryptString(REFRESH, env.SESSION_KEY),
			new Date(Date.now() + 8 * 3600_000).toISOString(),
			'repo,project',
			new Date(Date.now() + 86400_000).toISOString()
		)
		.run();
	return { cookie: `session=${secret}`, secret, id };
}

/** Dummy values for every path param, so each route can be called. */
const PARAM_VALUES: Record<string, string> = {
	sid: 'S_1',
	iid: 'I_1',
	cid: 'C_1',
	spid: 'SP_1',
	n: '7',
	id: '0f8fad5b-d9cb-469f-a165-70867728950e-a.png',
	owner: 'acme',
	repo: 'web',
	file: '0f8fad5b-d9cb-469f-a165-70867728950e-a.png'
};

function pathFor(key: RouteKey): { method: string; path: string } {
	const sp = key.indexOf(' ');
	const path = key.slice(sp + 1).replace(/:([a-zA-Z]+)/g, (_, k: string) => PARAM_VALUES[k] ?? 'x');
	return { method: key.slice(0, sp), path };
}

/**
 * A hostile GitHub: every call fails with an error body that echoes the Authorization header back.
 * If any handler copied GitHub's error text, headers or the request into its response, the token would show.
 */
function echoingGitHub(): void {
	vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input as RequestInfo, init);
		const auth = req.headers.get('authorization') ?? '';
		const body = JSON.stringify({ message: `Bad credentials`, documentation_url: 'https://docs.github.com', errors: [{ code: 'x', field: 'y' }] });
		const status = /graphql/.test(req.url) ? 200 : 502;
		if (status === 200) return Response.json({ errors: [{ type: 'SOMETHING', message: 'boom' }] }, { headers: { 'x-echo-auth': auth } });
		return new Response(body, { status, headers: { 'x-echo-auth': auth, 'content-type': 'application/json' } });
	});
}

function sampleBody(key: RouteKey): BodyInit | undefined {
	const { method } = pathFor(key);
	if (method === 'GET' || method === 'HEAD') return undefined;
	if (key === 'POST /items/:iid/attachments') return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
	return json({});
}

describe('token safety', () => {
	it('no route returns the access or refresh token, on success-shaped or error paths (GitHub failing loudly)', async () => {
		const { cookie } = await signInWithRefresh('tok-all');
		echoingGitHub();
		const keys = (Object.keys(routes) as RouteKey[]).filter((k) => k !== 'GET /spaces/:sid/live');
		expect(keys.length).toBeGreaterThan(60);
		for (const key of keys) {
			const { method, path } = pathFor(key);
			const q = key === 'POST /items/:iid/attachments' ? '?name=a.png' : key.includes('/changes') ? '?since=2026-01-01T00:00:00Z' : '';
			const headers: Record<string, string> = key === 'POST /items/:iid/attachments' ? { 'content-type': 'image/png' } : {};
			memoryLimiter.reset(); // the sweep makes more calls than one session may per minute
			// helpers.call throws on a leak (body or any header); check explicitly too.
			const res = await call('/api' + path + q, { method, cookie, body: sampleBody(key), headers });
			const text = (await res.text()) + JSON.stringify([...res.headers]);
			expect(text, key).not.toContain(ACCESS);
			expect(text, key).not.toContain(REFRESH);
			expect(res.headers.get('x-echo-auth'), key).toBeNull();
		}
	});

	it('routes added in round 3 (custom fields, presence, automation, import, attachments download) never leak, with valid input and a real space', async () => {
		const { cookie } = await signInWithRefresh('tok-round3');
		const uid = (await env.DB.prepare("select id from users where login = 'tok-round3'").first<{ id: string }>())!.id;
		const sid = await seedSpace(uid);
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, uid, 'tok-round3', new Date().toISOString()).run();
		echoingGitHub();
		const file = '0f8fad5b-d9cb-469f-a165-70867728950e-a.png';
		const cases: [string, string, unknown?][] = [
			['GET', `/spaces/${sid}/custom-fields`],
			['POST', `/spaces/${sid}/fields`, { name: 'Team', dataType: 'TEXT' }],
			['PATCH', `/spaces/${sid}/fields/F_1`, { name: 'Squad' }],
			['DELETE', `/spaces/${sid}/fields/F_1`],
			['PUT', `/items/I_1/presence`, { sid }],
			['PUT', `/items/I_1/presence`, { sid, leave: true }],
			['GET', `/spaces/${sid}/automation`],
			['PUT', `/spaces/${sid}/automation/actor`],
			['DELETE', `/spaces/${sid}/automation/actor`],
			['POST', `/spaces/${sid}/items`, { repo: 'R_1', title: 'Imported', clientRequestId: crypto.randomUUID(), assignees: ['bob'], labels: ['x'] }],
			['GET', `/items/I_1/attachments`],
			['GET', `/attachments/acme/web/1/${file}`],
			['GET', `/attachments/acme/web/1/${file}?download=1`],
			['DELETE', `/items/I_1/attachments/${file}`],
			['PATCH', `/spaces/${sid}/config`, { rev: 1, patch: { automation: { prOpened: null, prMerged: null } } }]
		];
		for (const [method, path, body] of cases) {
			memoryLimiter.reset();
			const res = await call('/api' + path, { method, cookie, body: body === undefined ? undefined : json(body) });
			expect(res.status, path).not.toBe(400); // valid input: the handler really ran
			const text = (await res.text()) + JSON.stringify([...res.headers]);
			expect(text, path).not.toContain(ACCESS);
			expect(text, path).not.toContain(REFRESH);
			expect(res.headers.get('x-echo-auth'), path).toBeNull();
		}
		// Webhook automation with a consenting person, GitHub failing loudly: nothing reaches the response or the log.
		const payload = json({ action: 'closed', repository: { full_name: 'acme/web' }, pull_request: { number: 3, body: 'Fixes #1', merged: true } });
		const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)))].map((b) => b.toString(16).padStart(2, '0')).join('');
		await call('/api/webhooks/github', {
			method: 'POST',
			csrf: false,
			body: payload,
			headers: { 'x-github-event': 'pull_request', 'x-github-delivery': crypto.randomUUID(), 'x-hub-signature-256': `sha256=${sig}` }
		});
		const log = JSON.stringify((await env.DB.prepare('select * from automation_log where space_id = ?1').bind(sid).all()).results);
		expect(log).toContain('can no longer open'); // the failure was logged, as our own words
		expect(log).not.toContain(ACCESS);
		expect(log).not.toContain(REFRESH);
	});

	it('GitHub error text that echoes the Authorization header is scrubbed from every app API error (message and details)', async () => {
		const { cookie } = await signInWithRefresh('tok-echo-text');
		// A GitHub that puts the request's Authorization header into its own error text: REST message,
		// REST errors[] details, and GraphQL errors[] messages.
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(input as RequestInfo, init);
			const auth = req.headers.get('authorization') ?? '';
			const raw = auth.replace(/^Bearer\s+/i, '');
			if (/graphql/.test(req.url)) return Response.json({ data: null, errors: [{ type: 'FORBIDDEN', message: `Resource not accessible with ${auth} (${raw})`, path: [raw] }] });
			const status = [404, 403, 422, 409, 502][req.url.length % 5]!;
			const body = { message: `Not Found for ${auth}; token=${raw}`, errors: [{ code: 'custom', field: 'authorization', message: `Header was ${auth}`, value: raw }] };
			return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
		});
		const keys = (Object.keys(routes) as RouteKey[]).filter((k) => k !== 'GET /spaces/:sid/live');
		let errors = 0;
		for (const key of keys) {
			const { method, path } = pathFor(key);
			const q = key === 'POST /items/:iid/attachments' ? '?name=a.png' : key.includes('/changes') ? '?since=2026-01-01T00:00:00Z' : '';
			const headers: Record<string, string> = key === 'POST /items/:iid/attachments' ? { 'content-type': 'image/png' } : {};
			memoryLimiter.reset();
			const res = await call('/api' + path + q, { method, cookie, body: sampleBody(key), headers });
			const text = (await res.text()) + JSON.stringify([...res.headers]);
			if (res.status >= 400) errors++;
			expect(text, key).not.toContain(ACCESS);
			expect(text, key).not.toContain(REFRESH);
			expect(text, key).not.toMatch(/Bearer\s+\S{6,}/i);
			expect(text, key).not.toMatch(/gh[opusr]_[A-Za-z0-9_]{4,}/);
		}
		expect(errors).toBeGreaterThan(30); // the sweep really hit the error paths
	});

	it('redaction helpers scrub GitHub tokens, bearer values and long secrets, and leave ordinary text alone', async () => {
		const { redactText, redactValue } = await import('../src/redact');
		const s = redactText('a gho_abc123XYZ b ghu_x1y2z3 c ghs_aaaa d ghr_bbbb e github_pat_11ABCDEFG0123456789 f Bearer abc.def-ghi_jkl', [], { strict: true });
		expect(s).not.toMatch(/gh[opusr]_|github_pat_|abc\.def/);
		expect(redactText(`key ${'a1'.repeat(20)} and ${'Ab3x'.repeat(12)}`, [], { strict: true })).toBe('key [redacted] and [redacted]');
		expect(redactText(`key ${'a1'.repeat(20)}`)).toContain('a1a1'); // strict only
		const plain = 'Could not resolve to an Issue with the number of 7. acme/web/contents/.attachments/7/x.png feature-APP-12-a-very-long-branch-name-here';
		expect(redactText(plain, [], { strict: true })).toBe(plain);
		expect(redactValue({ m: 'my-secret-value', n: [1, { k: 'x my-secret-value' }] }, ['my-secret-value'])).toEqual({ m: '[redacted]', n: [1, { k: 'x [redacted]' }] });
	});

	it('the suite-wide leak scanner catches a token in a body or a header', async () => {
		await expect(assertNoTokenLeak(Response.json({ error: { message: `bad ${ACCESS}` } }), 'x')).rejects.toThrow(/token leak/);
		await expect(assertNoTokenLeak(new Response('ok', { headers: { 'x-debug': REFRESH } }), 'x')).rejects.toThrow(/token leak/);
		await expect(assertNoTokenLeak(new Response('ok'), 'x')).resolves.toBeUndefined();
	});

	it('GET /me never includes the token', async () => {
		const { cookie } = await signInWithRefresh('tok-me');
		mockGitHub().on('GET', '/user/orgs', []);
		const res = await call('/api/me', { cookie });
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).not.toContain(ACCESS);
		expect(text).not.toMatch(/token|ciphertext/i);
	});

	it('session cookie is HttpOnly, SameSite=Lax and Secure on https (and __Host- prefixed)', async () => {
		const PROD = 'https://boardapp.example.workers.dev';
		const prodEnv = { ...env, APP_URL: PROD } as typeof env;
		delete (prodEnv as { DEV_MODE?: string }).DEV_MODE;
		const ctx = createExecutionContext();
		const login = await app.fetch(new Request(PROD + '/api/auth/login', { redirect: 'manual' }), prodEnv, ctx);
		await waitOnExecutionContext(ctx);
		const loc = new URL(login.headers.get('location')!);
		const state = loc.searchParams.get('state')!;
		const oauth = /(__Host-oauth|oauth)=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')!;
		mockGitHub()
			.on('POST', /^github\.com\/login\/oauth\/access_token/, { access_token: ACCESS, refresh_token: REFRESH, expires_in: 28800, scope: 'repo,project', token_type: 'bearer' })
			.on('GET', '/user', { id: 99001, login: 'tok-cookie', name: null, avatar_url: null })
			.on('GET', '/user/orgs', []);
		const ctx2 = createExecutionContext();
		const res = await app.fetch(
			new Request(`${PROD}/api/auth/callback?code=c&state=${state}`, { headers: { cookie: `${oauth[1]}=${oauth[2]}` }, redirect: 'manual' }),
			prodEnv,
			ctx2
		);
		await waitOnExecutionContext(ctx2);
		expect(res.status).toBe(302);
		const set = res.headers.getSetCookie().find((c) => /session=/.test(c))!;
		expect(set).toMatch(/^__Host-session=/);
		expect(set).toMatch(/;\s*HttpOnly/i);
		expect(set).toMatch(/;\s*SameSite=Lax/i);
		expect(set).toMatch(/;\s*Secure/i);
		expect(set).toMatch(/;\s*Path=\//i);
		expect(set).not.toContain(ACCESS);
		expect(res.headers.get('location')).not.toContain(ACCESS);

		// Stored encrypted: neither token appears in the row, and the row id is a hash, not the cookie secret.
		const row = await env.DB.prepare(
			"select s.id, s.token_ciphertext, s.refresh_ciphertext from sessions s join users u on u.id = s.user_id where u.login = 'tok-cookie'"
		).first<{ id: string; token_ciphertext: string; refresh_ciphertext: string }>();
		expect(row).toBeTruthy();
		const secret = /session=([^;]+)/.exec(set)![1]!;
		expect(row!.id).toBe(await sha256Hex(secret));
		for (const v of [row!.token_ciphertext, row!.refresh_ciphertext]) {
			expect(v).not.toContain(ACCESS);
			expect(v).not.toContain(REFRESH);
			expect(v).not.toContain(btoa(ACCESS).slice(0, 12));
		}
		expect(row!.token_ciphertext).not.toBe(row!.refresh_ciphertext);
	});

	it('the same token encrypts differently each time (random IV), so D1 rows cannot be compared', async () => {
		const a = await encryptString(ACCESS, env.SESSION_KEY);
		const b = await encryptString(ACCESS, env.SESSION_KEY);
		expect(a).not.toBe(b);
		expect(a).not.toContain(ACCESS);
	});

	it('no table in D1 holds a token in plain text', async () => {
		await signInWithRefresh('tok-scan');
		const tables = await env.DB.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_cf_%' and name != 'd1_migrations'").all<{ name: string }>();
		for (const { name } of tables.results) {
			const rows = await env.DB.prepare(`select * from "${name}"`).all();
			const dump = JSON.stringify(rows.results);
			expect(dump, name).not.toContain(ACCESS);
			expect(dump, name).not.toContain(REFRESH);
		}
	});

	it('logout revokes the session server side: the old cookie stops working even if the browser keeps it', async () => {
		const { cookie, id } = await signInWithRefresh('tok-logout');
		mockGitHub().on('GET', '/user/orgs', []);
		expect((await call('/api/me', { cookie })).status).toBe(200);
		const out = await call('/api/auth/logout', { method: 'POST', cookie });
		expect(out.status).toBe(204);
		const cleared = out.headers.getSetCookie().join('\n');
		expect(cleared).toMatch(/session=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i);
		const row = await env.DB.prepare('select revoked_at from sessions where id = ?1').bind(id).first<{ revoked_at: string | null }>();
		expect(row!.revoked_at).not.toBeNull();
		// Replaying the cookie after logout is refused.
		expect((await call('/api/me', { cookie })).status).toBe(401);
		expect((await call('/api/spaces', { cookie })).status).toBe(401);
	});

	it('forged, tampered or guessed cookies are rejected', async () => {
		const { secret } = await signInWithRefresh('tok-forge');
		mockGitHub().on('GET', '/user/orgs', []);
		const flip = secret.slice(0, -1) + (secret.endsWith('A') ? 'B' : 'A');
		for (const cookie of [`session=${flip}`, 'session=', `session=${randomToken()}`, `session=${await sha256Hex(secret)}`, 'session=../../etc', `session=${secret}x`]) {
			expect((await call('/api/me', { cookie })).status, cookie).toBe(401);
		}
		// The session row id (a hash) is not usable as a cookie, and the real cookie still works.
		expect((await call('/api/me', { cookie: `session=${secret}` })).status).toBe(200);
	});

	it('an expired session is rejected', async () => {
		const { cookie, id } = await signInWithRefresh('tok-expired');
		await env.DB.prepare('update sessions set expires_at = ?1 where id = ?2').bind(new Date(Date.now() - 1000).toISOString(), id).run();
		expect((await call('/api/me', { cookie })).status).toBe(401);
	});

	it('webhooks without a valid signature are rejected', async () => {
		const gh = mockGitHub();
		const payload = json({ action: 'edited', issue: { node_id: 'I_1' }, repository: { node_id: 'R_1' } });
		const hdr = { 'x-github-event': 'issues', 'x-github-delivery': crypto.randomUUID(), 'content-type': 'application/json' };
		const none = await call('/api/webhooks/github', { method: 'POST', body: payload, headers: hdr, csrf: false });
		expect(none.status).toBe(401);
		const wrong = await call('/api/webhooks/github', {
			method: 'POST',
			body: payload,
			headers: { ...hdr, 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
			csrf: false
		});
		expect(wrong.status).toBe(401);
		// Signed with the right secret but over a different body.
		const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload + ' ')));
		const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
		const tampered = await call('/api/webhooks/github', { method: 'POST', body: payload, headers: { ...hdr, 'x-hub-signature-256': `sha256=${hex}` }, csrf: false });
		expect(tampered.status).toBe(401);
		const body = (await tampered.json()) as { error: { code: string } };
		expect(body.error.code).toBe('bad_signature');
		expect(gh.calls).toHaveLength(0);
	});
});
