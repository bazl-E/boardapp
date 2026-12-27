import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { gh } from '../ctx';
import { decryptString, encryptString, randomToken, sha256B64url } from '../crypto';
import type { AppEnv } from '../env';
import { HttpError } from '../errors';
import { GitHub } from '../github';
import { clientFor, githubAppOn, installUrl, type SignInVia } from '../github-app';
import { implement } from '../routes';
import { createSession, destroySession, GITHUB_TOKEN_URL, isLocalHttp, parseTokenResponse } from '../session';
import { ticketsOn } from './tickets';

/** GitHub scopes asked for at sign-in. No user:email: nothing reads GitHub email addresses (email notifications use an address the person types and confirms). */
export const OAUTH_SCOPES = 'repo project read:org read:user';
export const OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const STATE_TTL_MS = 10 * 60_000;
/** Bound into the sign-in state cookie's encryption (crypto.ts). */
export const OAUTH_STATE_PURPOSE = 'oauth-state';

/** The short-lived cookie holding state + PKCE verifier, AES-GCM encrypted (so also tamper-proof). */
export function oauthCookieName(c: Context<AppEnv>): string {
	return isLocalHttp(c) ? 'oauth' : '__Host-oauth';
}

interface OAuthState {
	state: string;
	verifier: string;
	next: string;
	via?: SignInVia;
	exp: number;
}

/**
 * Only same-origin paths; anything else falls back to /spaces (REV-06). Control characters and
 * backslashes are refused outright (browsers drop tab and newline in Location, so `/\t/evil`
 * would become `//evil`), then the value is resolved against a fixed origin and must stay on it.
 */
export function safeNext(next: string | undefined | null): string {
	const fallback = '/spaces';
	if (!next || !next.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
	const base = 'https://boardapp.invalid';
	let u: URL;
	try {
		u = new URL(next, base);
	} catch {
		return fallback;
	}
	if (u.origin !== base || next.startsWith('//')) return fallback;
	return u.pathname + u.search + u.hash;
}

function redirectUri(c: Context<AppEnv>): string {
	return new URL(c.req.url).origin + '/api/auth/callback';
}

function signInFailed(c: Context<AppEnv>, code: 'state_expired' | 'exchange_failed', why: string): Response {
	console.warn('sign-in failed', code, why);
	return c.redirect(`/?error=${code}`, 302);
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return d === 0;
}

implement('GET /auth/options', async (c) => ({ chooseRepos: githubAppOn(c.env) }));

implement('GET /auth/login', async (c, { query }) => {
	const via: SignInVia = query.via === 'app' ? 'app' : 'oauth';
	const client = clientFor(c.env, via);
	// Never fall back to the wider sign-in when someone asked for the limited one.
	if (!client) return c.redirect('/?error=app_unavailable', 302);
	const st: OAuthState = { state: randomToken(24), verifier: randomToken(48), next: safeNext(query.next), via, exp: Date.now() + STATE_TTL_MS };
	const challenge = await sha256B64url(st.verifier);
	setCookie(c, oauthCookieName(c), await encryptString(JSON.stringify(st), c.env.SESSION_KEY, OAUTH_STATE_PURPOSE), {
		path: '/',
		httpOnly: true,
		secure: !isLocalHttp(c),
		sameSite: 'Lax',
		maxAge: STATE_TTL_MS / 1000
	});
	const u = new URL(OAUTH_AUTHORIZE_URL);
	u.searchParams.set('client_id', client.id);
	u.searchParams.set('redirect_uri', redirectUri(c));
	// A GitHub App has fixed permissions instead of scopes.
	if (via === 'oauth') u.searchParams.set('scope', OAUTH_SCOPES);
	u.searchParams.set('state', st.state);
	u.searchParams.set('code_challenge', challenge);
	u.searchParams.set('code_challenge_method', 'S256');
	u.searchParams.set('allow_signup', 'true');
	return c.redirect(u.toString(), 302);
});

implement('GET /auth/callback', async (c, { query }) => {
	const raw = getCookie(c, oauthCookieName(c));
	deleteCookie(c, oauthCookieName(c), { path: '/', secure: !isLocalHttp(c) });
	// Cancel on GitHub's consent screen (REV-33): back to the sign-in screen with the reason.
	if (query.error || !query.code || !query.state) return c.redirect(`/?error=${encodeURIComponent((query.error ?? 'missing_code').slice(0, 60))}`, 302);
	// A failed sign-in goes back to the sign-in page with a short code (it explains it in plain words) instead of an
	// error body: this is a page the person lands on in the browser.
	if (!raw) return signInFailed(c, 'state_expired', 'no state cookie');
	let st: OAuthState;
	try {
		st = JSON.parse(await decryptString(raw, c.env.SESSION_KEY, OAUTH_STATE_PURPOSE)) as OAuthState;
	} catch {
		return signInFailed(c, 'state_expired', 'state cookie does not decrypt');
	}
	if (st.exp < Date.now() || !timingSafeEqual(st.state, query.state!)) return signInFailed(c, 'state_expired', 'state expired or does not match');

	const via: SignInVia = st.via === 'app' ? 'app' : 'oauth';
	const client = clientFor(c.env, via);
	if (!client) return signInFailed(c, 'exchange_failed', 'the GitHub App is not set up');
	const res = await fetch(GITHUB_TOKEN_URL, {
		method: 'POST',
		headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'boardapp' },
		body: JSON.stringify({
			client_id: client.id,
			client_secret: client.secret,
			code: query.code,
			redirect_uri: redirectUri(c),
			code_verifier: st.verifier
		})
	});
	const tokenJson = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	const tokens = res.ok ? parseTokenResponse(tokenJson) : null;
	// GitHub's reason (incorrect_client_credentials, bad_verification_code...) goes to the Worker log, not the page.
	if (!tokens) return signInFailed(c, 'exchange_failed', String(tokenJson.error ?? res.status).slice(0, 80));

	const ghUser = await new GitHub(tokens.accessToken).rest<{ id: number; login: string; name: string | null; avatar_url: string | null }>('GET', '/user');
	const row = await c.env.DB.prepare(
		`insert into users (id, github_id, login, name, avatar_url) values (?1, ?2, ?3, ?4, ?5)
		 on conflict (github_id) do update set login = excluded.login, name = excluded.name, avatar_url = excluded.avatar_url,
		   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
		 returning id`
	)
		.bind(crypto.randomUUID(), ghUser.id, ghUser.login, ghUser.name, ghUser.avatar_url)
		.first<{ id: string }>();
	if (!row) throw new HttpError(500, 'internal', 'Could not save the user');
	await createSession(c, { id: row.id, githubId: ghUser.id, login: ghUser.login, name: ghUser.name, avatarUrl: ghUser.avatar_url }, tokens, via);
	return c.redirect(safeNext(st.next), 302);
});

implement('POST /auth/logout', async (c) => {
	await destroySession(c);
	return null;
});

implement('GET /me', async (c, { session }) => {
	let orgs: { login: string; avatarUrl: string | null; blocksApp: boolean }[] = [];
	try {
		const list = await gh(session).rest<{ login: string; avatar_url: string | null }[]>('GET', '/user/orgs?per_page=100');
		orgs = list.map((o) => ({ login: o.login, avatarUrl: o.avatar_url, blocksApp: false }));
	} catch {
		/* read:org missing or GitHub down: still return the user */
	}
	return {
		user: { id: session.user.id, login: session.user.login, name: session.user.name, avatarUrl: session.user.avatarUrl },
		scopes: session.scopes,
		access: { chosenRepos: session.via === 'app', installUrl: session.via === 'app' ? installUrl(c.env) : null },
		tickets: ticketsOn(c.env),
		orgs
	};
});
