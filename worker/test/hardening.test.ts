import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSmartCommits } from '../src/automation';
import { decryptString, encryptString } from '../src/crypto';
import { GitHub } from '../src/github';
import { vapidSubject } from '../src/notify';
import { MAX_JSON_BODY } from '../src/routes';
import { seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

/** Security audit 2026-12-10 (replica/security-audit.md): small hardening fixes, each with the test that would have caught it. */

afterEach(() => vi.unstubAllGlobals());

describe('encryption purposes (SA-10)', () => {
	it('a value encrypted for one purpose does not decrypt for another, or without one', async () => {
		const c = await encryptString('{"state":"x"}', env.SESSION_KEY, 'oauth-state');
		expect(await decryptString(c, env.SESSION_KEY, 'oauth-state')).toBe('{"state":"x"}');
		await expect(decryptString(c, env.SESSION_KEY, 'mcp-github')).rejects.toThrow();
		await expect(decryptString(c, env.SESSION_KEY)).rejects.toThrow();
		// Stored tokens keep working: no purpose on both sides.
		expect(await decryptString(await encryptString('tok', env.SESSION_KEY), env.SESSION_KEY)).toBe('tok');
	});

	it('a sign-in state cookie made without the purpose (or for another one) is refused by the callback', async () => {
		const st = { state: 'abc', verifier: 'v'.repeat(43), next: '/spaces', exp: Date.now() + 60_000 };
		for (const cookie of [await encryptString(JSON.stringify(st), env.SESSION_KEY), await encryptString(JSON.stringify(st), env.SESSION_KEY, 'mcp-consent')]) {
			const res = await call('/api/auth/callback?code=c&state=abc', { cookie: `oauth=${encodeURIComponent(cookie)}` });
			expect(res.status).toBe(400);
			expect(((await res.json()) as { error: { code: string } }).error.code).toBe('oauth_state');
		}
	});
});

describe('the GitHub client sends the token only to the GitHub API (SA-11)', () => {
	it('refuses an absolute URL on another host without making the request', async () => {
		const seen: string[] = [];
		vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
			seen.push(String(input instanceof Request ? input.url : input));
			return Response.json({});
		});
		const g = new GitHub('gho_secret_token');
		await expect(g.raw('GET', 'https://evil.example/repos/a/b/issues?page=2')).rejects.toThrow(/another host/);
		await expect(g.raw('GET', 'http://api.github.com.evil.example/x')).rejects.toThrow(/another host/);
		expect(seen).toEqual([]);
		await g.raw('GET', 'https://api.github.com/repos/a/b/issues?page=2');
		await g.raw('GET', '/user');
		expect(seen).toEqual(['https://api.github.com/repos/a/b/issues?page=2', 'https://api.github.com/user']);
	});
});

describe('attachment proxy path segments (SA-12)', () => {
	it('refuses "." and ".." as owner or repo (they would walk up the GitHub API path)', async () => {
		const { cookie } = await signIn('alice');
		const gh = mockGitHub();
		const file = '0123abcd-0000-0000-0000-000000000000-a.png';
		for (const [o, r] of [
			['..', 'x'],
			['x', '..'],
			['.', 'x']
		]) {
			const res = await call(`/api/attachments/${o}/${r}/1/${file}`, { cookie });
			expect(res.status, `${o}/${r}`).toBeGreaterThanOrEqual(400);
			expect(res.status).toBeLessThan(500);
		}
		expect(gh.calls.length).toBe(0);
	});
});

describe('request size limits (SA-13)', () => {
	it('refuses a JSON body over the limit with 413 before parsing it', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const big = JSON.stringify({ rev: 1, patch: { description: 'x'.repeat(MAX_JSON_BODY) } });
		const res = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: big });
		expect(res.status).toBe(413);
	});

	it('refuses an unsigned or oversized webhook delivery before reading the body', async () => {
		const unsigned = await call('/api/webhooks/github', { method: 'POST', body: '{}', headers: { 'x-github-delivery': 'd1' } });
		expect(unsigned.status).toBe(401);
		const huge = await call('/api/webhooks/github', {
			method: 'POST',
			body: '{}',
			headers: { 'x-github-delivery': 'd2', 'x-hub-signature-256': 'sha256=00', 'content-length': String(26 * 1024 * 1024) }
		});
		expect(huge.status).toBe(413);
	});
});

describe('no personal contact in the code (SA-14)', () => {
	it('the push contact comes from VAPID_SUBJECT or the app URL', () => {
		expect(vapidSubject({ ...env, VAPID_SUBJECT: 'mailto:ops@example.com' })).toBe('mailto:ops@example.com');
		expect(vapidSubject({ ...env, VAPID_SUBJECT: undefined, APP_URL: 'https://board.example/' })).toBe('https://board.example');
		expect(vapidSubject({ ...env, VAPID_SUBJECT: undefined, APP_URL: 'http://localhost:8787' })).toBe('mailto:admin@example.com');
	});
});

describe('smart commits on a hostile commit message (SA-15)', () => {
	it('a megabyte of repeated keys parses in a few milliseconds, and commands on the first line still work', () => {
		const t = Date.now();
		const out = parseSmartCommits('APP-7 #done\n' + 'APP-'.repeat(250_000) + 'x', 'APP');
		expect(Date.now() - t).toBeLessThan(200);
		expect(out).toEqual([{ key: 'APP-7', statusSlug: 'done' }]);
	});
});

describe('attachment uploads without Content-Length (SA-28)', () => {
	it('a chunked multipart body over the limit is refused with 413 while reading, before GitHub is called', async () => {
		const { cookie } = await signIn('alice');
		const gh = mockGitHub();
		const chunk = new Uint8Array(1024 * 1024).fill(65);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(ctl) {
				if (sent++ < 30) ctl.enqueue(chunk);
				else ctl.close();
			}
		});
		const res = await call('/api/items/I_1/attachments', {
			method: 'POST',
			cookie,
			body,
			headers: { 'content-type': 'multipart/form-data; boundary=xyz' },
			// @ts-expect-error: Node and workerd need this for a streamed request body
			duplex: 'half'
		});
		expect(res.status).toBe(413);
		expect(sent).toBeLessThan(30);
		expect(gh.calls.length).toBe(0);
	});
});
