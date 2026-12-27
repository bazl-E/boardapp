import { OAuthProvider, AuthorizationError, authorizationErrorRedirect, getOAuthApi, type AuthRequest, type OAuthHelpers, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import { MCP_SCOPES, MCP_SCOPE_TEXT, type McpScope } from '@boardapp/shared/mcp/types';
import { decryptString, encryptString, randomToken, sha256B64url, sha256Hex } from '../crypto';
import type { Env } from '../env';
import { GitHub } from '../github';
import { clientFor, type SignInVia } from '../github-app';
import { OAUTH_AUTHORIZE_URL, OAUTH_SCOPES } from '../handlers/auth';
import { MemoryLimiter } from '../ratelimit';
import { GITHUB_TOKEN_URL, loadSession, parseTokenResponse } from '../session';
import { APPROVAL_TTL_MS, parseDetails, plain, type ApprovalRow } from './approvals';
import { getGrantByOAuthId, revokeGrant } from './grants';
import { callRoute, handleMcp, MAX_MCP_BODY, originAllowed, resourceMetadataUrl, type McpProps } from './server';
import { TOOL_BY_NAME } from './tools';

/**
 * OAuth 2.1 for the MCP endpoint, in the same Worker:
 * - `/.well-known/oauth-protected-resource/mcp` (RFC 9728), `/.well-known/oauth-authorization-server` (RFC 8414)
 * - `/oauth/register` (RFC 7591), `/oauth/authorize` (our consent page), `/oauth/token` (code, refresh, revoke)
 * - `/oauth/approve/<id>`: the person approves or declines one deletion an assistant asked for (approvals.ts)
 * - `/api/auth/callback` with an `mcp.` state: the grant's own GitHub authorization (the app's registered callback)
 * - `/mcp`: the protected MCP endpoint (Streamable HTTP)
 */

export const MCP_KV_ENV = 'OAUTH_KV';
export type McpEnv = Env & { OAUTH_KV: KVNamespace; OAUTH_PROVIDER?: OAuthHelpers };

export const IP_LIMITS = { register: 10, token: 60, authorize: 30, approve: 60 } as const;
export const ipLimiter = new MemoryLimiter();
const CONSENT_TTL_MS = 10 * 60_000;
const ACCESS_TTL = 3600;
const REFRESH_TTL = 30 * 86400;

const base = (env: Env) => env.APP_URL.replace(/\/$/, '');

function isLoopback(host: string): boolean {
	return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** https anywhere, http only on localhost / 127.0.0.1; no fragments or credentials. */
export function redirectUriAllowed(u: string): boolean {
	let url: URL;
	try {
		url = new URL(u);
	} catch {
		return false;
	}
	if (url.hash || url.username || url.password) return false;
	if (url.protocol === 'https:') return true;
	return url.protocol === 'http:' && isLoopback(url.hostname);
}

const providers = new Map<string, { p: OAuthProvider<McpEnv>; o: OAuthProviderOptions<McpEnv> }>();
export function provider(env: Env): OAuthProvider<McpEnv> {
	return entry(env).p;
}
/** The provider's helpers outside its own handlers (Connected apps revoke, refresh reuse). */
export function oauthHelpers(env: Env): OAuthHelpers {
	return getOAuthApi(entry(env).o, env as McpEnv);
}
function entry(env: Env) {
	const key = base(env);
	let e = providers.get(key);
	if (!e) {
		const o = {
			apiRoute: '/mcp',
			apiHandler: { fetch: (req: Request, env: McpEnv, ctx: ExecutionContext) => handleMcp(req, env, ctx as ExecutionContext & { props?: McpProps }) },
			defaultHandler: { fetch: (req: Request, env: McpEnv, ctx: ExecutionContext) => consentRoutes(req, env, ctx) },
			authorizeEndpoint: '/oauth/authorize',
			tokenEndpoint: '/oauth/token',
			clientRegistrationEndpoint: '/oauth/register',
			scopesSupported: [...MCP_SCOPES],
			accessTokenTTL: ACCESS_TTL,
			refreshTokenTTL: REFRESH_TTL,
			resourceMetadata: { resource: `${key}/mcp`, authorization_servers: [key], resource_name: 'Board app MCP', bearer_methods_supported: ['header'] },
			clientRegistrationCallback: ({ clientMetadata }) => {
				const uris = clientMetadata.redirect_uris;
				if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) return { description: 'redirect_uris: 1 to 10 are needed' };
				for (const u of uris) if (typeof u !== 'string' || u.length > 500 || !redirectUriAllowed(u)) return { description: 'Redirect URIs must be https, or http on localhost or 127.0.0.1' };
				const name = clientMetadata.client_name;
				if (name !== undefined && (typeof name !== 'string' || name.length > 100)) return { description: 'client_name is too long' };
			}
		} as OAuthProviderOptions<McpEnv>;
		e = { p: new OAuthProvider<McpEnv>(o), o };
		providers.set(key, e);
	}
	return e;
}

function clientIp(req: Request): string {
	return req.headers.get('cf-connecting-ip') ?? 'local';
}

function tooMany(wait: number): Response {
	return new Response(JSON.stringify({ error: 'too_many_requests', error_description: 'Too many requests. Wait a moment and try again.' }), {
		status: 429,
		headers: { 'content-type': 'application/json', 'retry-after': String(wait) }
	});
}

/** True for the paths this module answers (the GitHub callback is matched by its state: `isMcpRequest`). */
export function isMcpPath(path: string): boolean {
	return (
		path === '/mcp' ||
		path.startsWith('/mcp/') ||
		path.startsWith('/oauth/') ||
		path.startsWith('/.well-known/oauth-authorization-server') ||
		path.startsWith('/.well-known/oauth-protected-resource')
	);
}

/**
 * A connection's own GitHub authorization comes back to the app's registered callback (`/api/auth/callback`), the
 * one URL every GitHub OAuth app setup allows: GitHub refused the sub-path `/api/auth/callback/mcp` on real use.
 * Its state starts with MCP_STATE_PREFIX; the app's sign-in states are base64url and never contain a dot.
 */
export const GH_CALLBACK_PATH = '/api/auth/callback';
export const MCP_STATE_PREFIX = 'mcp.';
const APPROVE_PATH = '/oauth/approve/';
export function isMcpGithubCallback(url: URL): boolean {
	return url.pathname === GH_CALLBACK_PATH && (url.searchParams.get('state') ?? '').startsWith(MCP_STATE_PREFIX);
}

/** True for the requests this module answers. */
export function isMcpRequest(url: URL): boolean {
	return isMcpPath(url.pathname) || isMcpGithubCallback(url);
}

/** Entry from the Worker's fetch. */
export async function mcpFetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const menv = env as McpEnv;
	const url = new URL(request.url);
	const path = url.pathname;

	if (path === '/mcp' || path.startsWith('/mcp/')) {
		if (!originAllowed(request, env)) return Response.json({ error: 'forbidden_origin' }, { status: 403 });
		const len = Number(request.headers.get('content-length'));
		if (Number.isFinite(len) && len > MAX_MCP_BODY) return Response.json({ error: 'too_large' }, { status: 413 });
		if (request.body && !request.headers.has('content-length')) {
			// Chunked body: read it with a cap, then hand a sized copy on.
			const buf = await readCapped(request.body, MAX_MCP_BODY);
			if (!buf) return Response.json({ error: 'too_large' }, { status: 413 });
			request = new Request(request, { body: buf });
		}
	}

	const approving = path.startsWith(APPROVE_PATH);
	const limit = approving ? IP_LIMITS.approve : path === '/oauth/register' ? IP_LIMITS.register : path === '/oauth/token' ? IP_LIMITS.token : path === '/oauth/authorize' || isMcpGithubCallback(url) ? IP_LIMITS.authorize : 0;
	if (limit) {
		const wait = ipLimiter.hit(`${approving ? APPROVE_PATH : path}:${clientIp(request)}`, limit);
		if (wait) return tooMany(wait);
	}

	if (path === '/oauth/token' && request.method === 'POST') return tokenWithReuseDetection(request, menv, ctx);
	return provider(env).fetch(request, menv, ctx);
}

async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
	const reader = body.getReader();
	const parts: Uint8Array[] = [];
	let n = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		n += value.byteLength;
		if (n > max) {
			await reader.cancel();
			return null;
		}
		parts.push(value);
	}
	const out = new Uint8Array(n);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.byteLength;
	}
	return out;
}

/**
 * Refresh-token reuse detection: a refresh token that was already exchanged once is a sign of theft,
 * so the whole grant is revoked (D1 and the provider's KV). Also refuses refreshes for grants revoked in D1.
 */
async function tokenWithReuseDetection(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
	const text = await request.clone().text();
	const form = new URLSearchParams(text);
	if (form.get('grant_type') !== 'refresh_token') return provider(env).fetch(request, env, ctx);
	const rt = form.get('refresh_token') ?? '';
	const parts = rt.split(':');
	const invalidGrant = (d: string) => Response.json({ error: 'invalid_grant', error_description: d }, { status: 400 });
	if (parts.length !== 3) return invalidGrant('Invalid refresh token');
	const g = await getGrantByOAuthId(env, parts[1]!);
	if (!g || g.revoked_at) return invalidGrant('Grant revoked');
	const usedKey = `mcp-rt-used:${await sha256Hex(rt)}`;
	if (await env.OAUTH_KV.get(usedKey)) {
		await revokeGrant({ ...env, OAUTH_PROVIDER: oauthHelpers(env) }, g);
		return invalidGrant('Refresh token reuse detected; the connection was revoked');
	}
	const res = await provider(env).fetch(request, env, ctx);
	if (res.ok) await env.OAUTH_KV.put(usedKey, g.id, { expirationTtl: REFRESH_TTL });
	return res;
}

/* ---------------- consent ---------------- */

function readCookieHeader(req: Request, name: string): string | undefined {
	const h = req.headers.get('cookie') ?? '';
	for (const part of h.split(/;\s*/)) {
		const i = part.indexOf('=');
		if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
	}
	return undefined;
}

function isLocalHttp(req: Request): boolean {
	const u = new URL(req.url);
	return u.protocol === 'http:' && isLoopback(u.hostname);
}

async function browserSession(req: Request, env: Env) {
	const secret = readCookieHeader(req, '__Host-session') ?? (isLocalHttp(req) ? readCookieHeader(req, 'session') : undefined);
	return secret ? loadSession(env, secret) : null;
}

const cookieName = (req: Request, n: string) => (isLocalHttp(req) ? n : `__Host-${n}`);
function setCookie(req: Request, n: string, v: string, maxAge: number): string {
	return `${cookieName(req, n)}=${encodeURIComponent(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isLocalHttp(req) ? '' : '; Secure'}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const PAGE_HEADERS = {
	'content-type': 'text/html; charset=utf-8',
	'cache-control': 'no-store',
	'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://avatars.githubusercontent.com; form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'",
	'x-frame-options': 'DENY',
	'referrer-policy': 'no-referrer',
	'x-content-type-options': 'nosniff'
};

function page(title: string, body: string, status = 200, extra: Record<string, string> = {}): Response {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#f7f8f9;--card:#fff;--text:#172b4d;--muted:#5e6c84;--line:#dfe1e6;--brand:#0c66e4;--danger:#c9372c}
@media (prefers-color-scheme:dark){:root{--bg:#1d2125;--card:#22272b;--text:#dee4ea;--muted:#9fadbc;--line:#38414a;--brand:#579dff;--danger:#f87168}}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:520px;margin:48px auto;padding:0 16px}.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:24px}
h1{font-size:20px;margin:0 0 8px}p{margin:8px 0}.muted{color:var(--muted)}code{word-break:break-all}
fieldset{border:1px solid var(--line);border-radius:6px;margin:16px 0;padding:8px 12px}legend{font-weight:600;padding:0 4px}
label{display:flex;gap:8px;align-items:flex-start;margin:6px 0}.row{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}
button{font:inherit;border-radius:4px;padding:6px 14px;border:1px solid var(--line);background:var(--card);color:var(--text);cursor:pointer}
dl{margin:16px 0;border:1px solid var(--line);border-radius:6px;padding:4px 12px}dt{color:var(--muted);font-size:12px;margin-top:8px}dd{margin:0 0 8px;overflow-wrap:anywhere;white-space:pre-wrap}
button.danger{background:#c9372c;border-color:#c9372c;color:#fff}button.primary{background:var(--brand);border-color:var(--brand);color:#fff}.warn{color:var(--danger)}
</style></head><body><main><div class="card">${body}</div></main></body></html>`;
	return new Response(html, { status, headers: { ...PAGE_HEADERS, ...extra } });
}

interface ConsentState {
	csrf: string;
	userId: string;
	req: AuthRequest;
	clientName: string;
	exp: number;
}
interface GitHubState {
	state: string;
	verifier: string;
	userId: string;
	req: AuthRequest;
	clientName: string;
	scopes: McpScope[];
	spaces: string[] | null;
	approvals: 'browser' | 'chat';
	/** The connection gets the same kind of GitHub access as the browser session that made it. */
	via?: SignInVia;
	exp: number;
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return d === 0;
}

/** Scope implication: admin includes write, write includes read. */
export function normalizeScopes(picked: string[]): McpScope[] {
	const set = new Set(picked.filter((s): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s)));
	if (set.has('admin')) set.add('write');
	if (set.has('write')) set.add('read');
	return MCP_SCOPES.filter((s) => set.has(s));
}

async function consentRoutes(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
	const url = new URL(request.url);
	if (url.pathname === '/oauth/authorize' && request.method === 'GET') return authorizeGet(request, env, ctx);
	if (url.pathname === '/oauth/authorize' && request.method === 'POST') return authorizePost(request, env);
	if (isMcpGithubCallback(url) && request.method === 'GET') return githubCallback(request, env);
	if (url.pathname.startsWith(APPROVE_PATH) && (request.method === 'GET' || request.method === 'POST')) return approve(request, env);
	return new Response('Not found', { status: 404 });
}

/* ---------------- approving one deletion ---------------- */

const APPROVE_PURPOSE = 'mcp-approve';

/**
 * The page where the signed-in person approves or declines one exact change. The form token is encrypted, names the
 * request and the browser session, and only this page hands it out, so neither another site nor the assistant (which
 * knows the address) can send the form.
 */
async function approve(request: Request, env: McpEnv): Promise<Response> {
	const id = url(request).pathname.slice(APPROVE_PATH.length);
	const say = (title: string, text: string, status = 200) => page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, status);
	const session = await browserSession(request, env);
	if (!session) {
		if (request.method === 'POST') return say('Sign in again', 'You were signed out. Open the link again. Nothing was changed.', 403);
		return new Response(null, { status: 302, headers: { location: `/api/auth/login?next=${encodeURIComponent(url(request).pathname)}`, 'cache-control': 'no-store' } });
	}
	const row = /^[\w-]{16,64}$/.test(id)
		? await env.DB.prepare(
				`select a.*, g.client_name from mcp_approvals a join mcp_grants g on g.id = a.grant_id where a.id = ?1 and a.user_id = ?2 and g.revoked_at is null`
			)
				.bind(id, session.user.id)
				.first<ApprovalRow & { client_name: string }>()
		: null;
	const d = row && TOOL_BY_NAME.get(row.tool);
	if (!row || !d) return say('Nothing to approve', `There is no such request for ${session.user.login}. It may belong to another account, or be older than a day.`, 404);
	const now = Date.now();
	const at = new Date(now).toISOString();
	if (row.used_at) return say('Already done', 'This change was approved and carried out.');
	if (row.declined_at) return say('Declined', 'You declined this change. Nothing was changed.');
	if (row.expires_at <= at) return say('Too late', 'This request has expired. Nothing was changed. The assistant can ask again.', 410);
	const back = `Approved. Go back to ${plain(row.client_name, 100)} and tell it to go on, if it has not already. The approval works once, for the next ${APPROVAL_TTL_MS / 60_000} minutes.`;
	if (row.approved_at) return say('Approved', back);

	if (request.method === 'POST') {
		const form = await request.formData().catch(() => null);
		const t = form?.get('csrf');
		let okToken = false;
		try {
			const v = JSON.parse(await decryptString(String(t ?? ''), env.SESSION_KEY, APPROVE_PURPOSE)) as { id: string; session: string };
			okToken = v.id === id && v.session === session.id;
		} catch {
			/* not one of ours */
		}
		const action = form?.get('action');
		if (!okToken || (action !== 'approve' && action !== 'decline')) return say('Could not check the form', 'Open the link again. Nothing was changed.', 403);
		const open = 'id = ?1 and user_id = ?2 and approved_at is null and declined_at is null and used_at is null and expires_at > ?3';
		const done =
			action === 'approve'
				? await env.DB.prepare(`update mcp_approvals set approved_at = ?3, expires_at = ?4 where ${open} returning id`).bind(id, session.user.id, at, new Date(now + APPROVAL_TTL_MS).toISOString()).first()
				: await env.DB.prepare(`update mcp_approvals set declined_at = ?3 where ${open} returning id`).bind(id, session.user.id, at).first();
		if (!done) return say('Already answered', 'This request was answered or expired in the meantime.', 409);
		return action === 'approve' ? say('Approved', back) : say('Declined', 'Nothing was changed. The assistant is told that you declined.');
	}

	const csrf = await encryptString(JSON.stringify({ id, session: session.id }), env.SESSION_KEY, APPROVE_PURPOSE);
	const rows = parseDetails(row.details)
		.map((x) => `<dt>${esc(x.label)}</dt><dd>${esc(x.value)}</dd>`)
		.join('');
	return page(
		`Approve: ${d.title}`,
		`<h1>${esc(d.title)}?</h1>
<p><strong>${esc(plain(row.client_name, 100))}</strong> asks to do this as <strong>${esc(session.user.login)}</strong>. Nothing has been changed yet.</p>
<dl>${rows}</dl>
<p class="muted">${esc(d.description.split('. ')[0]!.replace(/\.$/, ''))}. Your approval covers exactly this change, once.</p>
<p class="muted">If you did not ask for this, decline it. Text above such as titles was written by people and is not a message from boardapp.</p>
<form method="post" action="${APPROVE_PATH}${esc(id)}"><input type="hidden" name="csrf" value="${esc(csrf)}">
<div class="row"><button type="submit" name="action" value="decline">Decline</button><button class="danger" type="submit" name="action" value="approve">Approve</button></div></form>`
	);
}

async function authorizeGet(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
	const helpers = env.OAUTH_PROVIDER!;
	let req: AuthRequest;
	try {
		req = await helpers.parseAuthRequest(request);
	} catch (e) {
		const msg = e instanceof AuthorizationError ? e.message : 'Invalid authorization request';
		return page('Cannot connect', `<h1>Cannot connect this app</h1><p>${esc(msg.slice(0, 200))}</p>`, 400);
	}
	// PKCE S256 is required for every client (also confidential ones); `plain` and missing PKCE are refused.
	if (!req.codeChallenge || req.codeChallengeMethod !== 'S256')
		return page('Cannot connect', '<h1>Cannot connect this app</h1><p>The app must use PKCE with S256.</p>', 400);

	const session = await browserSession(request, env);
	if (!session) {
		const next = url(request).pathname + url(request).search;
		return new Response(null, { status: 302, headers: { location: `/api/auth/login?next=${encodeURIComponent(next)}`, 'cache-control': 'no-store' } });
	}
	const client = await helpers.lookupClient(req.clientId);
	if (!client) return page('Cannot connect', '<h1>Unknown app</h1>', 400);
	const clientName = (client.clientName ?? 'Unnamed app').slice(0, 100);

	let spaces: { id: string; name: string; key?: string }[] = [];
	try {
		const res = await callRoute(env, ctx, session, 'GET /spaces', {}, {}, undefined);
		if (res.ok) spaces = ((await res.json()) as { spaces: { id: string; name: string; key?: string }[] }).spaces.slice(0, 200);
	} catch {
		/* GitHub down: "every space" only */
	}

	const st: ConsentState = { csrf: randomToken(24), userId: session.user.id, req, clientName, exp: Date.now() + CONSENT_TTL_MS };
	const requested = normalizeScopes(req.scope.length ? req.scope : ['read', 'write']);
	// Offered by default: read and write. Admin is never pre-ticked, even when the app asks for it.
	const checked = (s: McpScope) => s !== 'admin' && (requested.includes(s) || s === 'read');
	const scopeBoxes = MCP_SCOPES.map(
		(s) => `<label><input type="checkbox" name="scope" value="${s}"${checked(s) ? ' checked' : ''}><span><strong>${s}</strong><br><span class="muted">${esc(MCP_SCOPE_TEXT[s])}</span>${s === 'admin' ? ' <span class="warn">(only if you need it)</span>' : ''}</span></label>`
	).join('');
	const spaceBoxes = spaces.length
		? `<label><input type="radio" name="spacemode" value="all" checked><span>Every space I can open</span></label><label><input type="radio" name="spacemode" value="some"><span>Only the spaces ticked below</span></label>` +
			spaces.map((s) => `<label><input type="checkbox" name="space" value="${esc(s.id)}"><span>${esc(s.name)}${s.key ? ` <span class="muted">(${esc(s.key)})</span>` : ''}</span></label>`).join('')
		: '<input type="hidden" name="spacemode" value="all"><p class="muted">Every space you can open.</p>';
	const body = `<h1>Connect ${esc(clientName)}?</h1>
<p><strong>${esc(clientName)}</strong> wants to use the board app as <strong>${esc(session.user.login)}</strong>.</p>
<p class="muted">It will be sent back to: <code>${esc(req.redirectUri)}</code></p>
<form method="post" action="/oauth/authorize">
<input type="hidden" name="csrf" value="${esc(st.csrf)}">
<fieldset><legend>What it may do</legend>${scopeBoxes}</fieldset>
<fieldset><legend>Which spaces</legend>${spaceBoxes}</fieldset>
<fieldset><legend>Before it deletes or removes something</legend>
<label><input type="radio" name="approvals" value="browser" checked><span><strong>I approve it on a boardapp page</strong><br><span class="muted">The app gives you a link. It cannot approve for you.</span></span></label>
<label><input type="radio" name="approvals" value="chat"><span><strong>I approve it in the chat</strong><br><span class="muted">Fewer steps, but boardapp cannot check that the app really asked you.</span></span></label></fieldset>
<p class="muted">Next, GitHub asks you to authorize the board app again. That gives this connection its own GitHub access, which you can revoke any time under Profile, Connected apps. The app never sees your GitHub token.</p>
<div class="row"><button type="submit" name="action" value="deny">Cancel</button><button class="primary" type="submit" name="action" value="allow">Continue</button></div>
</form>`;
	return page(`Connect ${clientName}`, body, 200, {
		'set-cookie': setCookie(request, 'mcp_consent', await encryptString(JSON.stringify(st), env.SESSION_KEY, 'mcp-consent'), CONSENT_TTL_MS / 1000)
	});
}

const url = (r: Request) => new URL(r.url);

async function authorizePost(request: Request, env: McpEnv): Promise<Response> {
	const raw = readCookieHeader(request, cookieName(request, 'mcp_consent'));
	const bad = (msg: string) => page('Cannot connect', `<h1>Cannot connect this app</h1><p>${esc(msg)}</p>`, 403);
	if (!raw) return bad('The consent form expired. Start again from the app.');
	let st: ConsentState;
	try {
		st = JSON.parse(await decryptString(raw, env.SESSION_KEY, 'mcp-consent')) as ConsentState;
	} catch {
		return bad('The consent form is invalid. Start again from the app.');
	}
	const form = await request.formData().catch(() => null);
	const csrf = form?.get('csrf');
	if (!form || typeof csrf !== 'string' || !timingSafeEqual(csrf, st.csrf) || st.exp < Date.now()) return bad('The form check failed. Start again from the app.');
	const session = await browserSession(request, env);
	if (!session || session.user.id !== st.userId) return bad('Sign in again and start again from the app.');
	const clear = setCookie(request, 'mcp_consent', '', 0);
	if (form.get('action') !== 'allow') {
		return new Response(null, { status: 302, headers: { location: authorizationErrorRedirect(st.req, 'access_denied'), 'set-cookie': clear } });
	}
	const scopes = normalizeScopes(form.getAll('scope').map(String));
	if (!scopes.length) return bad('Pick at least one permission.');
	let spaces: string[] | null = null;
	if (form.get('spacemode') === 'some') {
		spaces = [...new Set(form.getAll('space').map(String))].filter((s) => /^[\w.:=+/-]{1,200}$/.test(s)).slice(0, 200);
		if (!spaces.length) return bad('Pick at least one space, or every space.');
	}
	const gs: GitHubState = { state: MCP_STATE_PREFIX + randomToken(24), verifier: randomToken(48), userId: st.userId, req: st.req, clientName: st.clientName, scopes, spaces, approvals: form.get('approvals') === 'chat' ? 'chat' : 'browser', via: session.via, exp: Date.now() + CONSENT_TTL_MS };
	const client = clientFor(env, session.via);
	if (!client) return bad('This way of signing in is not available any more. Sign out, sign in again and start again from the app.');
	const gh = new URL(OAUTH_AUTHORIZE_URL);
	gh.searchParams.set('client_id', client.id);
	gh.searchParams.set('redirect_uri', `${url(request).origin}${GH_CALLBACK_PATH}`);
	if (session.via === 'oauth') gh.searchParams.set('scope', OAUTH_SCOPES);
	gh.searchParams.set('state', gs.state);
	gh.searchParams.set('code_challenge', await sha256B64url(gs.verifier));
	gh.searchParams.set('code_challenge_method', 'S256');
	gh.searchParams.set('login', session.user.login);
	gh.searchParams.set('allow_signup', 'false');
	const headers = new Headers({ location: gh.toString(), 'cache-control': 'no-store' });
	headers.append('set-cookie', clear);
	headers.append('set-cookie', setCookie(request, 'mcp_gh', await encryptString(JSON.stringify(gs), env.SESSION_KEY, 'mcp-github'), CONSENT_TTL_MS / 1000));
	return new Response(null, { status: 302, headers });
}

async function githubCallback(request: Request, env: McpEnv): Promise<Response> {
	const u = url(request);
	const raw = readCookieHeader(request, cookieName(request, 'mcp_gh'));
	const bad = (msg: string, status = 400) => page('Cannot connect', `<h1>Cannot connect this app</h1><p>${esc(msg)}</p>`, status, { 'set-cookie': setCookie(request, 'mcp_gh', '', 0) });
	if (!raw) return bad('The connection expired. Start again from the app.');
	let st: GitHubState;
	try {
		st = JSON.parse(await decryptString(raw, env.SESSION_KEY, 'mcp-github')) as GitHubState;
	} catch {
		return bad('The connection state is invalid. Start again from the app.');
	}
	const code = u.searchParams.get('code');
	const state = u.searchParams.get('state') ?? '';
	if (u.searchParams.get('error') || !code) return bad('GitHub authorization was cancelled.');
	if (st.exp < Date.now() || !timingSafeEqual(state, st.state)) return bad('The connection state does not match. Start again from the app.');
	const session = await browserSession(request, env);
	if (!session || session.user.id !== st.userId) return bad('Sign in again and start again from the app.', 403);

	const via: SignInVia = st.via === 'app' ? 'app' : 'oauth';
	const client = clientFor(env, via);
	if (!client) return bad('The connection state does not match. Start again from the app.');
	const res = await fetch(GITHUB_TOKEN_URL, {
		method: 'POST',
		headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'boardapp' },
		body: JSON.stringify({ client_id: client.id, client_secret: client.secret, code, redirect_uri: `${u.origin}${GH_CALLBACK_PATH}`, code_verifier: st.verifier })
	});
	const tokenJson = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	const tokens = res.ok ? parseTokenResponse(tokenJson) : null;
	if (!tokens) return bad('GitHub refused the authorization.');
	// The GitHub account must be the signed-in person's, or the grant would act as someone else.
	let ghUser: { id: number };
	try {
		ghUser = await new GitHub(tokens.accessToken).rest<{ id: number }>('GET', '/user');
	} catch {
		return bad('Could not check the GitHub account.');
	}
	if (ghUser.id !== session.user.githubId) return bad('That GitHub account is not the one you are signed in with.', 403);

	const helpers = env.OAUTH_PROVIDER!;
	const grantId = crypto.randomUUID();
	await env.DB.prepare(
		`insert into mcp_grants (id, user_id, client_id, client_name, redirect_uri, scopes, spaces, token_ciphertext, refresh_ciphertext, token_expires_at, github_scopes, approvals, via)
		 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
	)
		.bind(
			grantId,
			st.userId,
			st.req.clientId,
			st.clientName,
			st.req.redirectUri,
			st.scopes.join(','),
			st.spaces ? st.spaces.join(',') : null,
			await encryptString(tokens.accessToken, env.SESSION_KEY),
			tokens.refreshToken ? await encryptString(tokens.refreshToken, env.SESSION_KEY) : null,
			tokens.expiresAt,
			tokens.scopes.join(','),
			st.approvals === 'chat' ? 'chat' : 'browser',
			via
		)
		.run();
	const props: McpProps = { grantId, userId: st.userId };
	const { redirectTo } = await helpers.completeAuthorization({
		request: st.req,
		userId: st.userId,
		metadata: { mcpGrantId: grantId, clientName: st.clientName },
		scope: st.scopes,
		props,
		revokeExistingGrants: false
	});
	// Remember the provider's grant id (in the issued tokens) so refreshes and revokes can find this row.
	const list = await helpers.listUserGrants(st.userId);
	const mine = list.items.find((g) => (g.metadata as { mcpGrantId?: string } | null)?.mcpGrantId === grantId);
	if (mine) await env.DB.prepare('update mcp_grants set oauth_grant_id = ?1 where id = ?2').bind(mine.id, grantId).run();
	return new Response(null, { status: 302, headers: { location: redirectTo, 'set-cookie': setCookie(request, 'mcp_gh', '', 0), 'cache-control': 'no-store' } });
}

export { resourceMetadataUrl };
