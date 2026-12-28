import { TICKET_KEEP_DAYS } from '@boardapp/shared/tickets';
import { Hono } from 'hono';
import { ZodError } from 'zod';
import type { AppEnv, Env } from './env';
import { errorJson, HttpError } from './errors';
import { GitHubError } from './github';
import './handlers';
import { registerRoutes } from './routes';
import { sessionMiddleware } from './session';
import { securityHeaders } from './headers';
import { linkPreviewResponse } from './link-preview';
import { rateLimit } from './ratelimit';
import { isMcpRequest, mcpFetch } from './mcp/oauth';
import { registerMcpRoutes } from './mcp/routes';
import { hourly, HOURLY_CRON } from './cron';

export { SpaceRoom } from './space-room';

const api = new Hono<AppEnv>();

api.get('/health', (c) => c.json({ ok: true, service: 'boardapp', time: new Date().toISOString(), ...(c.env.DEV_MODE === '1' ? { dev: true } : {}) }));

api.use('*', sessionMiddleware);
api.use('*', rateLimit);
registerRoutes(api);
registerMcpRoutes(api);

api.all('*', (c) => errorJson(c, 404, 'not_found', `No route ${c.req.method} ${new URL(c.req.url).pathname}`));

api.onError((err, c) => {
	if (err instanceof HttpError) return errorJson(c, err.status, err.code, err.message, { retryAfter: err.retryAfter, details: err.details });
	if (err instanceof GitHubError) return errorJson(c, err.status, err.code, err.message, { retryAfter: err.retryAfter, details: err.details });
	if (err instanceof ZodError) return errorJson(c, 400, 'invalid', 'Invalid input', { details: err.issues });
	console.error('unhandled', err);
	return errorJson(c, 500, 'internal', 'Something went wrong');
});

export const app = new Hono<AppEnv>();
app.use('*', securityHeaders);
app.route('/api', api);
// Outside /api: ticket links (run_worker_first, for link previews) and, without the assets layer, everything else.
app.all('*', async (c) => {
	if (!c.env.ASSETS) return c.text('Not found', 404);
	// Ticket links opened by a chat app's preview bot get the ticket's own tags (link-preview.ts).
	const preview = await linkPreviewResponse(c.req.raw, c.env, c.executionCtx);
	if (preview) return preview;
	// Always the whole page, never "304 Not Modified": the page's policy carries a hash of its inline script, which
	// can only be worked out from the body, and a browser takes a 304's headers over the ones it has cached.
	const headers = new Headers(c.req.raw.headers);
	headers.delete('if-none-match');
	headers.delete('if-modified-since');
	const page = await c.env.ASSETS.fetch(new Request(c.req.raw, { headers }));
	// The app is a signed-in tool, not a website: keep search engines from indexing any of its paths (a repository
	// board for any public repo under /gh/* was being indexed under the app's own domain). The marketing site is separate.
	const out = new Response(page.body, page);
	out.headers.set('X-Robots-Tag', 'noindex');
	return out;
});

/** Daily cleanup (03:00 UTC). */
export async function cleanup(env: Env, now = new Date()): Promise<void> {
	const days = (n: number) => new Date(now.getTime() - n * 86400_000).toISOString();
	await env.DB.batch([
		env.DB.prepare('delete from webhook_deliveries where received_at < ?1').bind(days(7)),
		env.DB.prepare('delete from notifications where created_at < ?1').bind(days(90)),
		// Idle (7 days, kept in expires_at), absolute (30 days after sign-in) and revoked sessions.
		env.DB.prepare('delete from sessions where expires_at < ?1 or created_at < ?2 or revoked_at is not null').bind(now.toISOString(), days(30)),
		env.DB.prepare('delete from automation_log where at < ?1').bind(days(30)),
		env.DB.prepare('delete from push_subscriptions where failure_count >= 3'),
		env.DB.prepare('delete from mcp_audit where at < ?1').bind(days(90)),
		env.DB.prepare('delete from mcp_approvals where expires_at < ?1').bind(now.toISOString()),
		env.DB.prepare('delete from mcp_grants where revoked_at < ?1').bind(days(90)),
		env.DB.prepare('delete from tickets where closed_at < ?1').bind(days(TICKET_KEEP_DAYS)),
		env.DB.prepare('delete from item_views where viewed_at < ?1').bind(days(90)),
		env.DB.prepare('delete from email_messages where created_at < ?1').bind(days(30)),
		// github.com change notifications (github-notify.ts): handled event ids and the app's own writes.
		env.DB.prepare('delete from github_events_seen where at < ?1').bind(days(7)),
		env.DB.prepare('delete from app_writes where at < ?1').bind(days(1))
	]);
}

export default {
	// MCP endpoint and its OAuth server (worker/src/mcp); everything else is the app.
	fetch: (request, env, ctx) => (isMcpRequest(new URL(request.url)) ? mcpFetch(request, env, ctx) : app.fetch(request, env, ctx)),
	async scheduled(controller, env, ctx) {
		// Hourly: email digests and filter subscriptions (cron.ts). Daily at 03:00 UTC: cleanup.
		if (controller.cron === HOURLY_CRON) ctx.waitUntil(hourly(env, Date.now(), ctx).catch((e) => console.warn('hourly failed', String(e))));
		else ctx.waitUntil(cleanup(env));
	}
} satisfies ExportedHandler<Env>;
