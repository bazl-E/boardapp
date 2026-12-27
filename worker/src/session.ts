import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { decryptString, encryptString, randomToken, sha256Hex } from './crypto';
import type { AppEnv, Env, Session, SessionUser } from './env';
import { clientFor, viaOf, type SignInVia } from './github-app';

export const SECURE_COOKIE = '__Host-session';
export const DEV_COOKIE = 'session';
/** Absolute maximum: a session ends 30 days after sign-in, however active it is. */
export const SESSION_DAYS = 30;
/** Idle timeout (sliding): a session ends 7 days after it was last used. */
export const IDLE_DAYS = 7;
const LAST_SEEN_EVERY_MS = 3600_000; // write last_seen_at at most hourly (D1 write budget)

/** When a session used at `now` expires: 7 days idle, never past 30 days after `createdAt`. */
export function slidingExpiry(createdAt: string, now = Date.now()): string {
	const absolute = Date.parse(createdAt) + SESSION_DAYS * 86400_000;
	return new Date(Math.min(now + IDLE_DAYS * 86400_000, Number.isFinite(absolute) ? absolute : now)).toISOString();
}

/** On http://localhost (and DEV_MODE) we cannot use `__Host-` (it needs Secure), so a plain name is used. */
export function isLocalHttp(c: Context<AppEnv>): boolean {
	const url = new URL(c.req.url);
	return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

export function cookieName(c: Context<AppEnv>): string {
	return isLocalHttp(c) ? DEV_COOKIE : SECURE_COOKIE;
}

function readCookie(c: Context<AppEnv>): string | undefined {
	return getCookie(c, SECURE_COOKIE) ?? (isLocalHttp(c) ? getCookie(c, DEV_COOKIE) : undefined);
}

interface SessionRow {
	id: string;
	token_ciphertext: string;
	scopes: string;
	expires_at: string;
	last_seen_at: string;
	created_at: string;
	token_expires_at: string | null;
	refresh_ciphertext: string | null;
	via: string;
	user_id: string;
	github_id: number;
	login: string;
	name: string | null;
	avatar_url: string | null;
}

const REFRESH_MARGIN_MS = 5 * 60_000;

export interface TokenSet {
	accessToken: string;
	scopes: string[];
	refreshToken: string | null;
	expiresAt: string | null;
}

/** Parse GitHub's token endpoint JSON. Returns null on `error`. */
export function parseTokenResponse(j: Record<string, unknown>, now = Date.now()): TokenSet | null {
	if (typeof j.access_token !== 'string' || !j.access_token) return null;
	const scope = typeof j.scope === 'string' ? j.scope : '';
	const expiresIn = typeof j.expires_in === 'number' ? j.expires_in : Number(j.expires_in);
	return {
		accessToken: j.access_token,
		scopes: scope.split(/[ ,]+/).filter(Boolean),
		refreshToken: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : null,
		expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(now + expiresIn * 1000).toISOString() : null
	};
}

export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';

/** Exchange a refresh token (GitHub expiring user tokens). Null when GitHub refuses. */
export async function refreshAccessToken(env: Env, refreshToken: string, via: SignInVia): Promise<TokenSet | null> {
	const client = clientFor(env, via);
	if (!client) return null;
	try {
		const res = await fetch(GITHUB_TOKEN_URL, {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'boardapp' },
			body: JSON.stringify({
				client_id: client.id,
				client_secret: client.secret,
				grant_type: 'refresh_token',
				refresh_token: refreshToken
			})
		});
		if (!res.ok) return null;
		return parseTokenResponse((await res.json()) as Record<string, unknown>);
	} catch {
		return null;
	}
}

/** Waits used when a parallel request is refreshing the same session (total about 2.5 s). */
export const REFRESH_WAITS_MS = [150, 300, 500, 700, 850];

/** Re-read the session row until its access token differs from `oldCiphertext`; the new token, or null. */
async function waitForRefreshedToken(env: Env, id: string, oldCiphertext: string): Promise<string | null> {
	for (const ms of REFRESH_WAITS_MS) {
		await new Promise((r) => setTimeout(r, ms));
		const r = await env.DB.prepare('select token_ciphertext from sessions where id = ?1 and revoked_at is null').bind(id).first<{ token_ciphertext: string }>();
		if (!r) return null;
		if (r.token_ciphertext !== oldCiphertext) {
			try {
				return await decryptString(r.token_ciphertext, env.SESSION_KEY);
			} catch {
				return null;
			}
		}
	}
	return null;
}

/** Load the session for a cookie secret, or null. Does not throw on bad or expired sessions. */
export async function loadSession(env: Env, secret: string): Promise<Session | null> {
	return loadSessionById(env, await sha256Hex(secret));
}

/**
 * Load a session by its row id: live only (not revoked, inside both the idle and the absolute limit), the
 * access token refreshed when it is about to expire. Null otherwise, also when the access token has expired
 * and there is no refresh token. Used for the cookie and for webhook automation's consenting person.
 */
export async function loadSessionById(env: Env, id: string): Promise<Session | null> {
	const now = new Date();
	const row = await env.DB.prepare(
		`select s.id, s.token_ciphertext, s.scopes, s.expires_at, s.last_seen_at, s.created_at, s.token_expires_at, s.refresh_ciphertext, s.via,
		        u.id as user_id, u.github_id, u.login, u.name, u.avatar_url
		   from sessions s join users u on u.id = s.user_id
		  where s.id = ?1 and s.revoked_at is null and s.expires_at > ?2 and s.created_at > ?3`
	)
		.bind(id, now.toISOString(), new Date(now.getTime() - SESSION_DAYS * 86400_000).toISOString())
		.first<SessionRow>();
	if (!row) return null;
	let token: string;
	let refreshToken: string | null = null;
	try {
		token = await decryptString(row.token_ciphertext, env.SESSION_KEY);
		if (row.refresh_ciphertext) refreshToken = await decryptString(row.refresh_ciphertext, env.SESSION_KEY);
	} catch {
		return null; // key rotated or row corrupted: treat as signed out
	}
	if (!refreshToken && row.token_expires_at && Date.parse(row.token_expires_at) <= Date.now()) return null; // expired, cannot refresh
	if (refreshToken && row.token_expires_at && Date.parse(row.token_expires_at) - Date.now() < REFRESH_MARGIN_MS) {
		const fresh = await refreshAccessToken(env, refreshToken, viaOf(row.via));
		if (fresh) {
			token = fresh.accessToken;
			// Only the request whose refresh token is still the stored one writes (REV-05).
			await env.DB.prepare('update sessions set token_ciphertext = ?1, refresh_ciphertext = ?2, token_expires_at = ?3 where id = ?4 and token_ciphertext = ?5')
				.bind(
					await encryptString(fresh.accessToken, env.SESSION_KEY),
					fresh.refreshToken ? await encryptString(fresh.refreshToken, env.SESSION_KEY) : row.refresh_ciphertext,
					fresh.expiresAt,
					row.id,
					row.token_ciphertext
				)
				.run();
		} else {
			// Refresh tokens are single use: parallel requests race, and all but one are refused.
			// The winner stores the new token in a moment, so wait for it before signing the user out.
			const won = await waitForRefreshedToken(env, row.id, row.token_ciphertext);
			if (!won) return null; // refresh really refused: sign in again
			token = won;
		}
	}
	return {
		id: row.id,
		user: { id: row.user_id, githubId: row.github_id, login: row.login, name: row.name, avatarUrl: row.avatar_url },
		token,
		via: viaOf(row.via),
		scopes: row.scopes ? row.scopes.split(',').map((s) => s.trim()).filter(Boolean) : [],
		expiresAt: row.expires_at,
		lastSeenAt: row.last_seen_at,
		createdAt: row.created_at
	};
}

/** Middleware: sets `c.var.session` (null when signed out). Slides the 7-day idle expiry at most hourly, capped at 30 days. */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
	c.set('session', null);
	const secret = readCookie(c);
	if (secret) {
		const s = await loadSession(c.env, secret);
		c.set('session', s);
		if (s && Date.now() - Date.parse(s.lastSeenAt) > LAST_SEEN_EVERY_MS) {
			const now = new Date();
			const expires = slidingExpiry(s.createdAt ?? now.toISOString(), now.getTime());
			c.executionCtx.waitUntil(
				c.env.DB.prepare('update sessions set last_seen_at = ?1, expires_at = ?2 where id = ?3').bind(now.toISOString(), expires, s.id).run()
			);
		}
	}
	await next();
};

/** Create a session row and set the cookie. Used by `GET /auth/callback`. */
export async function createSession(
	c: Context<AppEnv>,
	user: SessionUser,
	token: { accessToken: string; scopes: string[]; refreshToken?: string | null; expiresAt?: string | null },
	via: SignInVia = 'oauth'
): Promise<void> {
	const secret = randomToken(32);
	const id = await sha256Hex(secret);
	const createdAt = new Date().toISOString();
	const expires = slidingExpiry(createdAt);
	await c.env.DB.prepare(
		`insert into sessions (id, user_id, token_ciphertext, refresh_ciphertext, token_expires_at, scopes, user_agent, expires_at, created_at, via)
		 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
	)
		.bind(
			id,
			user.id,
			await encryptString(token.accessToken, c.env.SESSION_KEY),
			token.refreshToken ? await encryptString(token.refreshToken, c.env.SESSION_KEY) : null,
			token.expiresAt ?? null,
			token.scopes.join(','),
			c.req.header('user-agent')?.slice(0, 300) ?? null,
			expires,
			createdAt,
			via
		)
		.run();
	setCookie(c, cookieName(c), secret, {
		path: '/',
		httpOnly: true,
		secure: !isLocalHttp(c),
		sameSite: 'Lax',
		maxAge: SESSION_DAYS * 86400
	});
}

/** Revoke the current session and clear the cookie. Used by `POST /auth/logout`. */
export async function destroySession(c: Context<AppEnv>): Promise<void> {
	const s = c.get('session');
	if (s) await c.env.DB.prepare('update sessions set revoked_at = ?1 where id = ?2').bind(new Date().toISOString(), s.id).run();
	deleteCookie(c, cookieName(c), { path: '/', secure: !isLocalHttp(c) });
}
