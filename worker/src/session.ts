import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { decryptString, encryptString, randomToken, sha256Hex } from './crypto';
import type { AppEnv, Env, Session, SessionUser } from './env';

export const SECURE_COOKIE = '__Host-session';
export const DEV_COOKIE = 'session';
export const SESSION_DAYS = 30;
const LAST_SEEN_EVERY_MS = 3600_000; // write last_seen_at at most hourly (D1 write budget)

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
	user_id: string;
	github_id: number;
	login: string;
	name: string | null;
	avatar_url: string | null;
}

/** Load the session for a cookie secret, or null. Does not throw on bad or expired sessions. */
export async function loadSession(env: Env, secret: string): Promise<Session | null> {
	const id = await sha256Hex(secret);
	const row = await env.DB.prepare(
		`select s.id, s.token_ciphertext, s.scopes, s.expires_at, s.last_seen_at,
		        u.id as user_id, u.github_id, u.login, u.name, u.avatar_url
		   from sessions s join users u on u.id = s.user_id
		  where s.id = ?1 and s.revoked_at is null and s.expires_at > ?2`
	)
		.bind(id, new Date().toISOString())
		.first<SessionRow>();
	if (!row) return null;
	let token: string;
	try {
		token = await decryptString(row.token_ciphertext, env.SESSION_KEY);
	} catch {
		return null; // key rotated or row corrupted: treat as signed out
	}
	return {
		id: row.id,
		user: { id: row.user_id, githubId: row.github_id, login: row.login, name: row.name, avatarUrl: row.avatar_url },
		token,
		scopes: row.scopes ? row.scopes.split(',').map((s) => s.trim()).filter(Boolean) : [],
		expiresAt: row.expires_at,
		lastSeenAt: row.last_seen_at
	};
}

/** Middleware: sets `c.var.session` (null when signed out). Slides expiry at most hourly. */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
	c.set('session', null);
	const secret = readCookie(c);
	if (secret) {
		const s = await loadSession(c.env, secret);
		c.set('session', s);
		if (s && Date.now() - Date.parse(s.lastSeenAt) > LAST_SEEN_EVERY_MS) {
			const now = new Date();
			const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString();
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
	token: { accessToken: string; scopes: string[]; refreshToken?: string | null; expiresAt?: string | null }
): Promise<void> {
	const secret = randomToken(32);
	const id = await sha256Hex(secret);
	const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
	await c.env.DB.prepare(
		`insert into sessions (id, user_id, token_ciphertext, refresh_ciphertext, token_expires_at, scopes, user_agent, expires_at)
		 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
	)
		.bind(
			id,
			user.id,
			await encryptString(token.accessToken, c.env.SESSION_KEY),
			token.refreshToken ? await encryptString(token.refreshToken, c.env.SESSION_KEY) : null,
			token.expiresAt ?? null,
			token.scopes.join(','),
			c.req.header('user-agent')?.slice(0, 300) ?? null,
			expires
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
