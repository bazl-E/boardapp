import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { HttpError, unauthorized } from '../errors';
import { revokeGrant, splitList, type GrantRow } from './grants';
import { oauthHelpers } from './oauth';

/**
 * Browser API for the Connected apps page (session cookie, `X-Boardapp: 1` on writes, like every route):
 *   GET  /api/mcp/grants             the person's grants and their newest 100 audit rows
 *   POST /api/mcp/grants/:id/revoke  revoke now (the next MCP call or refresh is refused)
 *   POST /api/mcp/grants/:id/approvals  { mode }: where the person approves deletions (approvals.ts)
 * Never returns a token.
 */
export function registerMcpRoutes(api: Hono<AppEnv>): void {
	api.get('/mcp/grants', async (c) => {
		const s = c.get('session');
		if (!s) throw unauthorized();
		const rows = await c.env.DB.prepare('select * from mcp_grants where user_id = ?1 order by created_at desc limit 100').bind(s.user.id).all<GrantRow>();
		const auditRows = await c.env.DB.prepare(
			`select a.grant_id, g.client_name, a.tool, a.summary, a.result, a.at from mcp_audit a join mcp_grants g on g.id = a.grant_id
			  where a.user_id = ?1 order by a.at desc, a.id desc limit 100`
		)
			.bind(s.user.id)
			.all<{ grant_id: string; client_name: string; tool: string; summary: string; result: string; at: string }>();
		return c.json({
			grants: rows.results.map((g) => ({
				id: g.id,
				clientName: g.client_name,
				redirectUri: g.redirect_uri,
				scopes: splitList(g.scopes),
				spaces: g.spaces === null ? null : splitList(g.spaces),
				createdAt: g.created_at,
				lastUsedAt: g.last_used_at,
				revokedAt: g.revoked_at,
				approvals: g.approvals === 'chat' ? 'chat' : 'browser'
			})),
			audit: auditRows.results.map((a) => ({ grantId: a.grant_id, clientName: a.client_name, tool: a.tool, summary: a.summary, result: a.result, at: a.at }))
		});
	});

	api.post('/mcp/grants/:id/revoke', async (c) => {
		if (c.req.header('x-boardapp') !== '1') throw new HttpError(403, 'csrf', 'Missing X-Boardapp header');
		const s = c.get('session');
		if (!s) throw unauthorized();
		const g = await c.env.DB.prepare('select * from mcp_grants where id = ?1 and user_id = ?2').bind(c.req.param('id'), s.user.id).first<GrantRow>();
		if (!g) throw new HttpError(404, 'not_found', 'No such connection');
		await revokeGrant({ ...c.env, OAUTH_PROVIDER: oauthHelpers(c.env) }, g);
		return c.json({ ok: true });
	});

	api.post('/mcp/grants/:id/approvals', async (c) => {
		if (c.req.header('x-boardapp') !== '1') throw new HttpError(403, 'csrf', 'Missing X-Boardapp header');
		const s = c.get('session');
		if (!s) throw unauthorized();
		const mode = ((await c.req.json().catch(() => null)) as { mode?: unknown } | null)?.mode;
		if (mode !== 'browser' && mode !== 'chat') throw new HttpError(400, 'invalid', 'mode must be browser or chat');
		const r = await c.env.DB.prepare('update mcp_grants set approvals = ?1 where id = ?2 and user_id = ?3 and revoked_at is null returning id').bind(mode, c.req.param('id'), s.user.id).first();
		if (!r) throw new HttpError(404, 'not_found', 'No such connection');
		return c.json({ ok: true });
	});
}
