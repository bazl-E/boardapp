import { decryptString, encryptString } from '../crypto';
import type { Env, Session } from '../env';
import { viaOf } from '../github-app';
import { refreshAccessToken } from '../session';

/** A row of `mcp_grants` with the GitHub token decrypted. Never returned to a client. */
export interface GrantRow {
	id: string;
	oauth_grant_id: string | null;
	user_id: string;
	client_id: string;
	client_name: string;
	redirect_uri: string;
	scopes: string;
	spaces: string | null;
	token_ciphertext: string;
	refresh_ciphertext: string | null;
	token_expires_at: string | null;
	github_scopes: string;
	created_at: string;
	last_used_at: string | null;
	revoked_at: string | null;
	/** Where the person approves deletions and removals: `browser` or `chat` (approvals.ts). */
	approvals: string;
	/** The client opens links for the person (MCP URL elicitation), as it said at `initialize`. */
	url_elicitation: number;
	/** The GitHub app the connection's token came from (github-app.ts). */
	via: string;
}

export const splitList = (s: string | null): string[] => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

export async function getGrant(env: Env, id: string): Promise<GrantRow | null> {
	return env.DB.prepare('select * from mcp_grants where id = ?1').bind(id).first<GrantRow>();
}

export async function getGrantByOAuthId(env: Env, oauthGrantId: string): Promise<GrantRow | null> {
	return env.DB.prepare('select * from mcp_grants where oauth_grant_id = ?1').bind(oauthGrantId).first<GrantRow>();
}

const REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * The grant's own GitHub session (never a browser session's token). Refreshes an expiring GitHub token
 * with the grant's own refresh token. Null when the grant is revoked, its user is gone, or GitHub
 * refused the refresh (the person must connect the app again).
 */
export async function grantSession(env: Env, g: GrantRow): Promise<Session | null> {
	if (g.revoked_at) return null;
	const u = await env.DB.prepare('select id, github_id, login, name, avatar_url from users where id = ?1')
		.bind(g.user_id)
		.first<{ id: string; github_id: number; login: string; name: string | null; avatar_url: string | null }>();
	if (!u) return null;
	let token: string;
	try {
		token = await decryptString(g.token_ciphertext, env.SESSION_KEY);
	} catch {
		return null;
	}
	if (g.token_expires_at && Date.parse(g.token_expires_at) - Date.now() < REFRESH_MARGIN_MS) {
		if (!g.refresh_ciphertext) {
			if (Date.parse(g.token_expires_at) <= Date.now()) return null;
		} else {
			let rt: string;
			try {
				rt = await decryptString(g.refresh_ciphertext, env.SESSION_KEY);
			} catch {
				return null;
			}
			const fresh = await refreshAccessToken(env, rt, viaOf(g.via));
			if (!fresh) return null;
			token = fresh.accessToken;
			await env.DB.prepare('update mcp_grants set token_ciphertext = ?1, refresh_ciphertext = ?2, token_expires_at = ?3 where id = ?4 and token_ciphertext = ?5')
				.bind(
					await encryptString(fresh.accessToken, env.SESSION_KEY),
					fresh.refreshToken ? await encryptString(fresh.refreshToken, env.SESSION_KEY) : g.refresh_ciphertext,
					fresh.expiresAt,
					g.id,
					g.token_ciphertext
				)
				.run();
		}
	}
	const now = new Date().toISOString();
	return {
		id: `mcp:${g.id}`,
		user: { id: u.id, githubId: u.github_id, login: u.login, name: u.name, avatarUrl: u.avatar_url },
		token,
		via: viaOf(g.via),
		scopes: splitList(g.github_scopes),
		expiresAt: now,
		lastSeenAt: now,
		createdAt: g.created_at
	};
}

/** Revoke in D1 (immediate: every call re-reads the row), dropping the stored GitHub token, and in the OAuth provider's KV (tokens). */
export async function revokeGrant(env: Env & { OAUTH_PROVIDER?: { revokeGrant(id: string, userId: string): Promise<void> } }, g: GrantRow): Promise<void> {
	await env.DB.prepare("update mcp_grants set revoked_at = coalesce(revoked_at, ?1), token_ciphertext = '', refresh_ciphertext = null where id = ?2").bind(new Date().toISOString(), g.id).run();
	if (g.oauth_grant_id && env.OAUTH_PROVIDER) {
		try {
			await env.OAUTH_PROVIDER.revokeGrant(g.oauth_grant_id, g.user_id);
		} catch {
			/* D1 revocation already stops every call */
		}
	}
}

export async function audit(env: Env, g: GrantRow, tool: string, summary: string, result: string): Promise<void> {
	await env.DB.batch([
		env.DB.prepare('insert into mcp_audit (grant_id, user_id, tool, summary, result) values (?1, ?2, ?3, ?4, ?5)').bind(g.id, g.user_id, tool.slice(0, 60), summary.slice(0, 300), result.slice(0, 60)),
		env.DB.prepare('update mcp_grants set last_used_at = ?1 where id = ?2').bind(new Date().toISOString(), g.id)
	]);
}

/** Calls in the last 24 hours (daily limit), counted from the audit log. */
export async function callsToday(env: Env, grantId: string): Promise<number> {
	const r = await env.DB.prepare('select count(*) as n from mcp_audit where grant_id = ?1 and at > ?2')
		.bind(grantId, new Date(Date.now() - 86400_000).toISOString())
		.first<{ n: number }>();
	return r?.n ?? 0;
}
