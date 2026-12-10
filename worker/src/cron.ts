import type { Env, Session } from './env';
import { appUrl, layout, localParts, mailStatus, MAX_PER_RUN, MAX_PER_USER_HOUR, runDigests, sendMail, unsubscribeLinks, type EmailRow, EMAIL_COLUMNS } from './email';
import { callRoute } from './mcp/server';
import { loadSessionById } from './session';
import { routeFromKey } from '@boardapp/shared/keys';
import { runSprintAutomation } from './sprint-auto';

/** Cron triggers (wrangler.jsonc). The free plan allows 5; we use 2. */
export const DAILY_CRON = '0 3 * * *';
export const HOURLY_CRON = '0 * * * *';

/** Filter subscriptions run per hourly invocation (each search is one or more GitHub calls with the subscriber's token). */
export const MAX_FILTER_RUNS = 5;
/** Rows listed in a filter email. */
export const FILTER_ROWS = 50;

/**
 * Hourly: automatic sprint start and complete (as each space's automation account, sprint-auto.ts), then daily
 * digests that are due, then filter subscriptions, sharing one send budget (subrequests).
 */
export async function hourly(env: Env, now = Date.now(), ctx?: ExecutionContext): Promise<{ digests: number; filters: number; sprints: number }> {
	const sprints = await runSprintAutomation(env, now, ctx).catch((e) => {
		console.warn('sprint automation failed', String(e));
		return 0;
	});
	const d = await runDigests(env, now, MAX_PER_RUN);
	if (d.limited) return { digests: d.sent, filters: 0, sprints };
	const f = await runFilterSubscriptions(env, now, ctx);
	return { digests: d.sent, filters: f, sprints };
}

export interface SubDueRow {
	frequency: 'daily' | 'weekly';
	hour: number;
	weekday: number | null;
	time_zone: string;
	last_sent_at: string | null;
}

/** Due when the local hour is reached on a matching day and nothing went out yet on that local day. */
export function subscriptionDue(s: SubDueRow, now: number): boolean {
	const cur = localParts(now, s.time_zone);
	if (cur.hour < s.hour) return false;
	if (s.frequency === 'weekly' && cur.weekday !== s.weekday) return false;
	if (!s.last_sent_at) return true;
	return localParts(s.last_sent_at, s.time_zone).ymd < cur.ymd;
}

interface SubJob extends SubDueRow {
	id: string;
	user_id: string;
	filter_name: string;
	query: string;
	space_id: string | null;
}

/** The subscriber's newest live session (their own token; never anyone else's). */
async function sessionOf(env: Env, userId: string): Promise<Session | null> {
	const r = await env.DB.prepare('select id from sessions where user_id = ?1 and revoked_at is null and expires_at > ?2 order by last_seen_at desc limit 1')
		.bind(userId, new Date().toISOString())
		.first<{ id: string }>();
	return r ? loadSessionById(env, r.id) : null;
}

const noCtx: ExecutionContext = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

export async function runFilterSubscriptions(env: Env, now = Date.now(), ctx: ExecutionContext = noCtx): Promise<number> {
	if (!mailStatus(env).available) return 0;
	const jobs = (await env.DB.prepare(
		`select s.id, s.user_id, s.frequency, s.hour, s.weekday, s.time_zone, s.last_sent_at, f.name as filter_name, f.query, f.space_id
		   from filter_subscriptions s join saved_filters f on f.id = s.filter_id order by s.last_sent_at is not null, s.last_sent_at limit 500`
	).all<SubJob>()).results.filter((j) => subscriptionDue(j, now));
	let sent = 0;
	const stamp = (id: string, error: string | null) =>
		env.DB.prepare('update filter_subscriptions set last_sent_at = ?1, last_error = ?2 where id = ?3').bind(new Date(now).toISOString(), error, id).run();
	for (const j of jobs.slice(0, MAX_FILTER_RUNS)) {
		const mail = await env.DB.prepare(`select ${EMAIL_COLUMNS} from email_settings where user_id = ?1`).bind(j.user_id).first<EmailRow>();
		if (!mail?.address || !mail.verified_at || !mail.enabled) {
			await stamp(j.id, 'Email is off or the address is not confirmed');
			continue;
		}
		const recent = await env.DB.prepare("select count(*) as n from email_messages where user_id = ?1 and created_at > ?2 and kind in ('immediate', 'filter')")
			.bind(j.user_id, new Date(now - 3600_000).toISOString())
			.first<{ n: number }>();
		if ((recent?.n ?? 0) >= MAX_PER_USER_HOUR) continue; // try again next hour
		const session = await sessionOf(env, j.user_id);
		if (!session) {
			await stamp(j.id, 'No active sign-in: open boardapp to keep this subscription running');
			continue;
		}
		const res = await callRoute(env, ctx, session, 'GET /search', {}, { q: j.query, ...(j.space_id ? { spaces: j.space_id } : {}) }, undefined);
		if (!res.ok) {
			await stamp(j.id, res.status === 400 ? 'The filter query is not valid any more' : `Search failed (${res.status})`);
			continue;
		}
		const data = (await res.json()) as { results: { spaceKey: string; item: { key: string; title: string } }[]; cursor: string | null };
		const rows = data.results.slice(0, FILTER_ROWS);
		const app = appUrl(env);
		const links = await unsubscribeLinks(env, j.user_id, `sub:${j.id}`, now);
		const count = `${rows.length}${data.cursor || data.results.length > FILTER_ROWS ? '+' : ''}`;
		const rendered = layout({
			subject: `${j.filter_name}: ${count} work ${rows.length === 1 ? 'item' : 'items'}`,
			heading: j.filter_name,
			intro: rows.length ? `Work items matching your saved filter (${j.frequency === 'daily' ? 'daily' : 'weekly'} subscription).` : 'Nothing matches this filter right now.',
			blocks: [
				...rows.map((r) => ({ line: `${r.item.key}: ${r.item.title}`, href: `${app}/s/${r.spaceKey}/item/${routeFromKey(r.item.key) ?? ''}`, linkText: 'Open' })),
				{ line: 'See every match in the app.', href: `${app}/search?q=${encodeURIComponent(j.query)}`, linkText: 'Open the search' }
			],
			appUrl: app,
			unsubUrl: links.page,
			footer: 'You get this because you subscribed to this filter in boardapp.'
		});
		const out = await sendMail(env, { ...rendered, to: mail.address, userId: j.user_id, kind: 'filter', unsubscribeApiUrl: links.api }, now);
		if (out === 'limited') break;
		await stamp(j.id, out === 'sent' ? null : 'The mail provider did not accept the message');
		if (out === 'sent') sent++;
	}
	return sent;
}
