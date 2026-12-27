import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { expect, vi } from 'vitest';
import { sha256B64url, randomToken } from '../../src/crypto';
import worker from '../../src/index';
import { signIn, KNOWN_TOKENS } from '../helpers';

export const ORIGIN = 'http://localhost:8787';
export const RESOURCE = `${ORIGIN}/mcp`;
export const REDIRECT = 'http://localhost:3333/callback';
/** The grant's own GitHub token handed out by the mocked GitHub token endpoint. */
export const GRANT_GH_TOKEN = 'gho_mcpgrant';
export const GRANT_GH_REFRESH = 'ghr_mcpgrant';
KNOWN_TOKENS.add(GRANT_GH_TOKEN);
KNOWN_TOKENS.add(GRANT_GH_REFRESH);

/** Every response body and header seen by the MCP tests, for the leak sweep. */
export const seen: string[] = [];

let ipCounter = 0;
export function freshIp(): string {
	ipCounter++;
	return `10.9.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

export async function send(path: string, init: RequestInit & { ip?: string } = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', init.ip ?? freshIp());
	const ctx = createExecutionContext();
	const req = new Request(path.startsWith('http') ? path : ORIGIN + path, { ...init, headers, redirect: 'manual' });
	const res = await worker.fetch(req as never, env as never, ctx);
	await waitOnExecutionContext(ctx);
	seen.push((await res.clone().text()) + '\n' + [...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n'));
	return res;
}

export function cookiesFrom(res: Response): Record<string, string> {
	const out: Record<string, string> = {};
	for (const sc of res.headers.getSetCookie()) {
		const [pair] = sc.split(';');
		const i = pair!.indexOf('=');
		out[pair!.slice(0, i)] = decodeURIComponent(pair!.slice(i + 1));
	}
	return out;
}
export const cookieHeader = (c: Record<string, string>) =>
	Object.entries(c)
		.filter(([, v]) => v)
		.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
		.join('; ');

export async function register(redirectUris: string[] = [REDIRECT], ip?: string): Promise<Response> {
	return send('/oauth/register', {
		method: 'POST',
		ip,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ client_name: 'Test AI', redirect_uris: redirectUris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
	});
}

export async function registerClient(): Promise<string> {
	const r = await register();
	expect(r.status).toBe(201);
	return ((await r.json()) as { client_id: string }).client_id;
}

export interface AuthorizeOpts {
	clientId: string;
	verifier?: string;
	method?: string | null;
	redirectUri?: string;
	scope?: string;
	resource?: string;
}

export async function authorizeUrl(o: AuthorizeOpts): Promise<string> {
	const u = new URL(`${ORIGIN}/oauth/authorize`);
	u.searchParams.set('response_type', 'code');
	u.searchParams.set('client_id', o.clientId);
	u.searchParams.set('redirect_uri', o.redirectUri ?? REDIRECT);
	u.searchParams.set('scope', o.scope ?? 'read write');
	u.searchParams.set('state', 'st123');
	u.searchParams.set('resource', o.resource ?? RESOURCE);
	if (o.method !== null) {
		const m = o.method ?? 'S256';
		u.searchParams.set('code_challenge', m === 'S256' ? await sha256B64url(o.verifier ?? 'v'.repeat(50)) : (o.verifier ?? 'v'.repeat(50)));
		u.searchParams.set('code_challenge_method', m);
	}
	return u.toString();
}

/** Mocks GitHub for the grant's own authorization: the token endpoint and GET /user. */
export function mockGitHubAuth(githubId: number, extra?: (url: URL, req: Request) => Response | null) {
	const calls: string[] = [];
	vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input as RequestInfo, init);
		const url = new URL(req.url);
		calls.push(`${req.method} ${url.host}${url.pathname}`);
		if (url.host === 'github.com' && url.pathname === '/login/oauth/access_token')
			return Response.json({ access_token: GRANT_GH_TOKEN, refresh_token: GRANT_GH_REFRESH, expires_in: 28800, scope: 'repo,project', token_type: 'bearer' });
		if (url.host === 'api.github.com' && url.pathname === '/user') return Response.json({ id: githubId, login: 'alice' });
		const r = extra?.(url, req);
		if (r) return r;
		return Response.json({ message: 'Not Found' }, { status: 404 });
	});
	return calls;
}

export interface Connected {
	clientId: string;
	accessToken: string;
	refreshToken: string;
	grantId: string;
	userId: string;
	cookie: string;
	sessionSecret: string;
	githubId: number;
}

/** The whole flow: register, sign in, consent, GitHub, code exchange. */
export async function connect(o: { scopes?: string[]; spaces?: string[]; login?: string; approvals?: string; via?: 'app' } = {}): Promise<Connected> {
	const clientId = await registerClient();
	const { cookie, userId } = await signIn(o.login ?? 'alice', 'gho_browser_' + randomToken(4).replace(/[^a-z0-9]/gi, 'x'));
	KNOWN_TOKENS.add(cookie.split('=')[1]!);
	if (o.via) await env.DB.prepare('update sessions set via = ?1 where user_id = ?2').bind(o.via, userId).run();
	const gid = (await env.DB.prepare('select github_id from users where id = ?1').bind(userId).first<{ github_id: number }>())!.github_id;
	mockGitHubAuth(gid);
	const verifier = randomToken(48);
	const page = await send(await authorizeUrl({ clientId, verifier }), { headers: { cookie } });
	expect(page.status).toBe(200);
	const html = await page.text();
	const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1]!;
	const jar = { ...Object.fromEntries(cookie.split('; ').map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])), ...cookiesFrom(page) };
	const form = new URLSearchParams();
	form.set('csrf', csrf);
	form.set('action', 'allow');
	for (const s of o.scopes ?? ['read', 'write']) form.append('scope', s);
	if (o.spaces) {
		form.set('spacemode', 'some');
		for (const s of o.spaces) form.append('space', s);
	} else form.set('spacemode', 'all');
	if (o.approvals) form.set('approvals', o.approvals);
	const post = await send('/oauth/authorize', { method: 'POST', headers: { cookie: cookieHeader(jar), 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
	expect(post.status).toBe(302);
	const gh = new URL(post.headers.get('location')!);
	expect(gh.host).toBe('github.com');
	expect([gh.searchParams.get('client_id'), gh.searchParams.has('scope')]).toEqual(o.via ? ['Iv1.app', false] : [(env as unknown as { GITHUB_CLIENT_ID: string }).GITHUB_CLIENT_ID, true]);
	// The registered callback exactly: GitHub refused the sub-path /api/auth/callback/mcp on real use.
	expect(new URL(gh.searchParams.get('redirect_uri')!).pathname).toBe('/api/auth/callback');
	expect(gh.searchParams.get('state')).toMatch(/^mcp\./);
	Object.assign(jar, cookiesFrom(post));
	const cb = await send(`/api/auth/callback?code=ghcode&state=${encodeURIComponent(gh.searchParams.get('state')!)}`, { headers: { cookie: cookieHeader(jar) } });
	expect(cb.status).toBe(302);
	const back = new URL(cb.headers.get('location')!);
	expect(back.origin + back.pathname).toBe(REDIRECT);
	const code = back.searchParams.get('code')!;
	const tok = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: RESOURCE });
	expect(tok.status).toBe(200);
	const t = (await tok.json()) as { access_token: string; refresh_token: string };
	const grant = (await env.DB.prepare('select id from mcp_grants where user_id = ?1 order by created_at desc').bind(userId).first<{ id: string }>())!;
	return { clientId, accessToken: t.access_token, refreshToken: t.refresh_token, grantId: grant.id, userId, cookie, sessionSecret: cookie.split('=')[1]!, githubId: gid };
}

export async function token(params: Record<string, string>, ip?: string): Promise<Response> {
	return send('/oauth/token', { method: 'POST', ip, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
}

let rpcId = 0;
export async function rpc(accessToken: string | null, method: string, params: unknown = {}, headers: Record<string, string> = {}): Promise<Response> {
	return send('/mcp', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'mcp-protocol-version': '2025-11-25',
			...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
			...headers
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params })
	});
}

export interface ToolResult {
	isError?: boolean;
	content: { type: string; text?: string }[];
	structuredContent?: { error?: { code: string; message: string }; result?: unknown; [k: string]: unknown };
}

export async function callTool(accessToken: string, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
	const res = await rpc(accessToken, 'tools/call', { name, arguments: args });
	expect(res.status).toBe(200);
	const j = (await res.json()) as { result?: ToolResult; error?: { code: number; message: string } };
	if (j.error) return { isError: true, content: [{ type: 'text', text: j.error.message }], structuredContent: { error: { code: `rpc_${j.error.code}`, message: j.error.message } } };
	return j.result!;
}

export const errCode = (r: ToolResult) => r.structuredContent?.error?.code ?? (r.isError ? 'error' : 'ok');

/** The approval request a destructive call answered with. */
export const approvalOf = (r: ToolResult): { approval: string; approveUrl?: string } => r.structuredContent!.result as { approval: string; approveUrl?: string };

/** The person's answer on the approval page, in their signed-in browser. */
export async function answer(cookie: string, id: string, action: 'approve' | 'decline' = 'approve'): Promise<Response> {
	const page = await send(`/oauth/approve/${id}`, { headers: { cookie } });
	expect(page.status).toBe(200);
	const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())![1]!;
	return send(`/oauth/approve/${id}`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf, action }).toString() });
}

/** A destructive call the whole way: ask, the person approves in the browser, call again with the approval. */
export async function callApproved(c: Pick<Connected, 'accessToken' | 'cookie'>, name: string, args: Record<string, unknown>): Promise<ToolResult> {
	const { approval } = approvalOf(await callTool(c.accessToken, name, args));
	expect((await answer(c.cookie, approval)).status).toBe(200);
	return callTool(c.accessToken, name, { ...args, approval });
}
