import { UnsubscribeScope } from '@boardapp/shared/email';
import type { Context } from 'hono';
import {
	applyUnsubscribe,
	appUrl,
	CONFIRM_EVERY_MS,
	confirmLink,
	EMAIL_COLUMNS,
	mailStatus,
	readMailToken,
	renderConfirm,
	sendMail,
	toSettings,
	validTimeZone,
	type EmailRow
} from '../email';
import type { AppEnv, Session } from '../env';
import { HttpError, notFound } from '../errors';
import { implement } from '../routes';

/* Email settings, confirmation, unsubscribe and the dev mail catcher (worker/src/email.ts has the rules). */

async function row(c: Context<AppEnv>, userId: string): Promise<EmailRow | null> {
	return c.env.DB.prepare(`select ${EMAIL_COLUMNS} from email_settings where user_id = ?1`).bind(userId).first<EmailRow>();
}

/** Mail a confirmation link to the address (at most one every 10 minutes). Returns false when skipped. */
async function sendConfirm(c: Context<AppEnv>, session: Session, address: string, r: EmailRow | null, now = Date.now()): Promise<boolean> {
	if (!mailStatus(c.env).available) return false;
	if (r?.confirm_sent_at && Date.parse(r.confirm_sent_at) > now - CONFIRM_EVERY_MS) return false;
	const link = await confirmLink(c.env, session.user.id, address, now);
	await c.env.DB.prepare('update email_settings set confirm_sent_at = ?1 where user_id = ?2').bind(new Date(now).toISOString(), session.user.id).run();
	const out = await sendMail(c.env, { ...renderConfirm(address, link, appUrl(c.env)), to: address, userId: session.user.id, kind: 'confirm' }, now);
	return out === 'sent';
}

implement('GET /me/email', async (c, { session }) => toSettings(c.env, await row(c, session.user.id)));

implement('PUT /me/email', async (c, { body, session }) => {
	if (!validTimeZone(body.timeZone)) throw new HttpError(400, 'invalid', 'Unknown time zone');
	const cur = await row(c, session.user.id);
	const next = body.address === undefined ? (cur?.address ?? null) : body.address ? body.address.trim() : null;
	const changed = (next ?? '').toLowerCase() !== (cur?.address ?? '').toLowerCase();
	await c.env.DB.prepare(
		`insert into email_settings (user_id, address, verified_at, confirm_sent_at, enabled, events, digest, digest_hour, time_zone) values (?1, ?2, null, null, ?3, ?4, ?5, ?6, ?7)
		 on conflict (user_id) do update set address = excluded.address,
		   verified_at = case when ?8 then null else email_settings.verified_at end,
		   confirm_sent_at = case when ?8 then null else email_settings.confirm_sent_at end,
		   enabled = excluded.enabled, events = excluded.events, digest = excluded.digest, digest_hour = excluded.digest_hour,
		   time_zone = excluded.time_zone, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
	)
		.bind(session.user.id, next, body.enabled ? 1 : 0, JSON.stringify([...new Set(body.events)]), body.digest ? 1 : 0, body.digestHour, body.timeZone, changed ? 1 : 0)
		.run();
	if (changed && next) await sendConfirm(c, session, next, null);
	return toSettings(c.env, await row(c, session.user.id));
});

implement('POST /me/email/confirm-again', async (c, { session }) => {
	const r = await row(c, session.user.id);
	if (!r?.address) throw new HttpError(400, 'invalid', 'Add an email address first');
	if (r.verified_at) return { ok: true as const };
	if (!mailStatus(c.env).available) throw new HttpError(409, 'conflict', 'Email is not set up on this server');
	if (!(await sendConfirm(c, session, r.address, r))) throw new HttpError(429, 'too_many_requests', 'A confirmation was sent a few minutes ago. Check your mailbox, or try again in 10 minutes.', 600);
	return { ok: true as const };
});

implement('POST /email/confirm', async (c, { body }) => {
	const t = await readMailToken(c.env, body.token, 'confirm');
	if (!t?.a) throw new HttpError(400, 'invalid', 'This confirmation link is not valid or has expired');
	const r = await c.env.DB.prepare('update email_settings set verified_at = ?1 where user_id = ?2 and lower(address) = lower(?3)')
		.bind(new Date().toISOString(), t.u, t.a)
		.run();
	if (!r.meta.changes) throw new HttpError(400, 'invalid', 'This link is for an address that is no longer in your settings');
	return { ok: true as const, address: t.a };
});

/**
 * One-click unsubscribe. The token comes in the URL (mail clients, RFC 8058, form body ignored) or the JSON body
 * (our /email/unsubscribe page). No session needed: the signed token names the person and what to turn off.
 */
implement('POST /email/unsubscribe', async (c, { query }) => {
	let token = query.token;
	if (!token && (c.req.header('content-type') ?? '').includes('application/json')) {
		try {
			const b = (await c.req.json()) as { token?: unknown };
			if (typeof b.token === 'string' && b.token.length <= 1000) token = b.token;
		} catch {
			/* not JSON */
		}
	}
	const t = token ? await readMailToken(c.env, token, 'unsub') : null;
	const scope = t ? UnsubscribeScope.safeParse(t.s) : null;
	if (!t || !scope?.success) throw new HttpError(400, 'invalid', 'This unsubscribe link is not valid or has expired');
	await applyUnsubscribe(c.env, t.u, scope.data);
	return { ok: true as const, scope: scope.data };
});

/* ---------- dev mail catcher (log provider, DEV_MODE only) ---------- */

function devOnly(c: Context<AppEnv>) {
	if (c.env.DEV_MODE !== '1') throw notFound('No route');
}

implement('GET /dev/mail', async (c) => {
	devOnly(c);
	const r = await c.env.DB.prepare(
		"select id, to_addr, kind, subject, text_body, html_body, created_at from email_messages where provider = 'log' order by created_at desc limit 100"
	).all<{ id: string; to_addr: string; kind: string; subject: string; text_body: string | null; html_body: string | null; created_at: string }>();
	return { messages: r.results.map((m) => ({ id: m.id, to: m.to_addr, kind: m.kind, subject: m.subject, text: m.text_body, html: m.html_body, createdAt: m.created_at })) };
});

implement('DELETE /dev/mail', async (c) => {
	devOnly(c);
	await c.env.DB.prepare("delete from email_messages where provider = 'log'").run();
	return null;
});

/* ---------- filter email subscriptions (sent by the hourly cron, cron.ts) ---------- */

export const MAX_FILTER_SUBSCRIPTIONS = 10;

interface SubRow {
	id: string;
	filter_id: string;
	filter_name: string;
	frequency: 'daily' | 'weekly';
	hour: number;
	weekday: number | null;
	time_zone: string;
	last_sent_at: string | null;
}
const toSub = (r: SubRow) => ({
	id: r.id,
	filterId: r.filter_id,
	filterName: r.filter_name,
	frequency: r.frequency,
	hour: r.hour,
	weekday: r.weekday,
	timeZone: r.time_zone,
	lastSentAt: r.last_sent_at
});
const SUB_SELECT =
	'select s.id, s.filter_id, f.name as filter_name, s.frequency, s.hour, s.weekday, s.time_zone, s.last_sent_at from filter_subscriptions s join saved_filters f on f.id = s.filter_id';

implement('GET /me/filter-subscriptions', async (c, { session }) => {
	const r = await c.env.DB.prepare(`${SUB_SELECT} where s.user_id = ?1 order by f.name, s.created_at`).bind(session.user.id).all<SubRow>();
	return { subscriptions: r.results.map(toSub) };
});

implement('POST /me/filter-subscriptions', async (c, { body, session }) => {
	if (!validTimeZone(body.timeZone)) throw new HttpError(400, 'invalid', 'Unknown time zone');
	if (body.frequency === 'weekly' && (body.weekday === null || body.weekday === undefined)) throw new HttpError(400, 'invalid', 'Pick a day of the week');
	const f = await c.env.DB.prepare('select id, query from saved_filters where id = ?1 and user_id = ?2').bind(body.filterId, session.user.id).first<{ id: string; query: string }>();
	if (!f) throw notFound('Filter not found');
	if (f.query.trim().startsWith('?')) throw new HttpError(400, 'invalid', 'This filter is a saved board view. Only search filters can be emailed.');
	const n = await c.env.DB.prepare('select count(*) as n from filter_subscriptions where user_id = ?1').bind(session.user.id).first<{ n: number }>();
	if ((n?.n ?? 0) >= MAX_FILTER_SUBSCRIPTIONS) throw new HttpError(409, 'conflict', `You can have ${MAX_FILTER_SUBSCRIPTIONS} filter subscriptions at most`);
	const id = crypto.randomUUID();
	await c.env.DB.prepare('insert into filter_subscriptions (id, user_id, filter_id, frequency, hour, weekday, time_zone) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
		.bind(id, session.user.id, f.id, body.frequency, body.hour, body.frequency === 'weekly' ? body.weekday : null, body.timeZone)
		.run();
	const r = await c.env.DB.prepare(`${SUB_SELECT} where s.id = ?1`).bind(id).first<SubRow>();
	return toSub(r!);
});

implement('DELETE /me/filter-subscriptions/:id', async (c, { params, session }) => {
	await c.env.DB.prepare('delete from filter_subscriptions where id = ?1 and user_id = ?2').bind(params.id, session.user.id).run();
	return null;
});
