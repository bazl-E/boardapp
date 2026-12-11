import { EmailEvent, type EmailSettings } from '@boardapp/shared/email';
import { routeFromKey } from '@boardapp/shared/keys';
import { b64url, b64decode } from './crypto';
import type { Env } from './env';
import type { NotifyEvent } from './notify';
import { itemUrl } from './notify';
import { redactText } from './redact';

/**
 * Email notifications (PLATFORM round 4).
 *
 * - Provider from `MAIL_PROVIDER`: `log` stores each message (with its bodies) in D1 for the dev-only mail
 *   catcher at /dev/mail and works only with DEV_MODE; `resend` posts to Resend's HTTP API with
 *   `RESEND_API_KEY`, and `brevo` to Brevo's transactional email API with `BREVO_API_KEY`, both sending as
 *   `MAIL_FROM` ("Name <address>" or a bare address, on a domain verified with the provider). Anything else, or a
 *   missing key, means email is off.
 * - Mail goes only to an address its owner confirmed through a signed link sent to that address.
 * - Every message has an unsubscribe link (a signed token naming the user and what to turn off, never a session
 *   or GitHub token) and RFC 8058 one-click headers.
 * - Limits: MAX_PER_USER_HOUR messages a user per hour, MAX_PER_EVENT per notification event, MAX_PER_RUN per
 *   cron run (each send is one subrequest), and a 429 from Resend stops the batch.
 */

export const RESEND_URL = 'https://api.resend.com/emails';
export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
export const MAX_PER_USER_HOUR = 12;
export const MAX_PER_EVENT = 10;
export const MAX_PER_RUN = 30;
export const CONFIRM_EVERY_MS = 10 * 60_000;
const UNSUB_DAYS = 180;
const CONFIRM_DAYS = 2;

export interface MailStatus {
	available: boolean;
	provider: 'log' | 'resend' | 'brevo' | null;
	reason: string | null;
}

export function mailStatus(env: Env): MailStatus {
	const p = (env.MAIL_PROVIDER ?? '').trim().toLowerCase();
	if (p === 'log') {
		if (env.DEV_MODE === '1') return { available: true, provider: 'log', reason: null };
		return { available: false, provider: null, reason: 'Email is off: the log provider only runs in development.' };
	}
	if (p === 'resend') {
		if (!env.RESEND_API_KEY) return { available: false, provider: null, reason: 'Email is off: this server has no Resend API key yet.' };
		if (!env.MAIL_FROM) return { available: false, provider: null, reason: 'Email is off: this server has no sender address (MAIL_FROM) yet.' };
		return { available: true, provider: 'resend', reason: null };
	}
	if (p === 'brevo') {
		if (!env.BREVO_API_KEY) return { available: false, provider: null, reason: 'Email is off: this server has no Brevo API key yet.' };
		if (!env.MAIL_FROM) return { available: false, provider: null, reason: 'Email is off: this server has no sender address (MAIL_FROM) yet.' };
		if (!senderOf(env.MAIL_FROM)) return { available: false, provider: null, reason: 'Email is off: the sender address (MAIL_FROM) is not an email address.' };
		return { available: true, provider: 'brevo', reason: null };
	}
	return { available: false, provider: null, reason: 'Email is not set up on this server, so only the inbox and browser push are used.' };
}

/** `Name <address>` or a bare `address`, as Brevo's { name, email } sender; null when it is not an address. */
export function senderOf(from: string): { name?: string; email: string } | null {
	const m = /^\s*(?:"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>|([^<>\s]+@[^<>\s]+))\s*$/.exec(from);
	if (!m) return null;
	const email = (m[2] ?? m[3])!;
	const name = m[1]?.trim();
	return name ? { name, email } : { email };
}

/* ---------------- signed tokens (unsubscribe, confirm) ---------------- */

export interface MailToken {
	/** user id */
	u: string;
	/** purpose */
	p: 'unsub' | 'confirm';
	/** unsubscribe scope: all, digest or sub:<id> */
	s?: string;
	/** confirm: the address being confirmed */
	a?: string;
	/** expiry, seconds since the epoch */
	x: number;
}

const te = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();
/** A key of its own, derived from SESSION_KEY with a label, so mail tokens can never be confused with anything else. */
function mailKey(env: Env): Promise<CryptoKey> {
	let k = keys.get(env.SESSION_KEY);
	if (!k) {
		k = crypto.subtle
			.digest('SHA-256', te.encode('boardapp-mail-token-v1:' + env.SESSION_KEY))
			.then((raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
		keys.set(env.SESSION_KEY, k);
	}
	return k;
}

function fromB64url(s: string): Uint8Array {
	return b64decode(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
}

export async function signMailToken(env: Env, t: Omit<MailToken, 'x'>, days: number, now = Date.now()): Promise<string> {
	const body = b64url(te.encode(JSON.stringify({ ...t, x: Math.floor(now / 1000) + days * 86400 })));
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await mailKey(env), te.encode(body)));
	return `${body}.${b64url(sig)}`;
}

export async function readMailToken(env: Env, token: string, purpose: MailToken['p'], now = Date.now()): Promise<MailToken | null> {
	const m = /^([A-Za-z0-9_-]{8,900})\.([A-Za-z0-9_-]{20,100})$/.exec(token);
	if (!m) return null;
	try {
		const ok = await crypto.subtle.verify('HMAC', await mailKey(env), fromB64url(m[2]!), te.encode(m[1]!));
		if (!ok) return null;
		const t = JSON.parse(new TextDecoder().decode(fromB64url(m[1]!))) as MailToken;
		if (t.p !== purpose || typeof t.u !== 'string' || typeof t.x !== 'number' || t.x * 1000 < now) return null;
		return t;
	} catch {
		return null;
	}
}

/* ---------------- time zones ---------------- */

export function validTimeZone(tz: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local date, hour and weekday of an instant in a time zone (UTC when the zone is unknown). */
export function localParts(at: Date | number | string, tz: string): { ymd: string; hour: number; weekday: number } {
	const d = new Date(at);
	let f: Intl.DateTimeFormat;
	try {
		f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short' });
	} catch {
		f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short' });
	}
	const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
	return { ymd: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: WEEKDAYS.indexOf(p.weekday ?? 'Sun') };
}

/* ---------------- rendering ---------------- */

export function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** People's text that goes into a message (summaries, titles, filter names): one line, no token-shaped text. */
function clean(s: string, max = 300): string {
	return redactText(s.replace(/[\r\n\t]+/g, ' ')).slice(0, max);
}

export interface Rendered {
	subject: string;
	text: string;
	html: string;
}

export interface MailBlock {
	/** One line of text (a work item's title when `key` is set), then an optional link. */
	line: string;
	href?: string;
	linkText?: string;
	/** A work item key, shown as a badge before the line. */
	key?: string;
}

/** Brand colours (the website's): ink, muted text, rules, page, accent and the logo's blue. */
const C = { ink: '#191c2a', muted: '#565c70', faint: '#80869a', rule: '#e4e6ef', page: '#f4f5fa', accent: '#4c3fd3', logo: '#3b5bdb', wash: '#f3f4f9' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** A button that works in every mail client (a table cell with a padded link). */
function button(href: string, label: string): string {
	return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 8px"><tr><td style="border-radius:8px;background:${C.accent}"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;font:600 15px/1.2 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px">${esc(label)}</a></td></tr></table>`;
}

/**
 * Our branded layout: the boardapp mark and name, a white card with a heading, an intro, an optional main button and
 * rows (work items get a key badge), then a footer with why it was sent and the settings and unsubscribe links.
 * Tables and inline styles only, so it looks the same in Gmail, Outlook and Apple Mail; without images it still
 * reads as boardapp (the name is text, the logo has alt text).
 */
export function layout(opts: {
	subject: string;
	heading: string;
	intro?: string;
	blocks: MailBlock[];
	appUrl: string;
	unsubUrl?: string;
	footer?: string;
	/** The main action, as a button under the intro. */
	button?: { href: string; label: string };
	/** A small note under the button (for example how long a link works). */
	note?: string;
	/** Show the button's link as text too, for clients that hide buttons. */
	showLink?: boolean;
}): Rendered {
	const app = opts.appUrl.replace(/\/$/, '');
	const settings = `${app}/settings/notifications`;
	const footer = opts.footer ?? 'You get this email because of your boardapp email settings.';
	const host = (() => {
		try {
			return new URL(app).host;
		} catch {
			return 'boardapp';
		}
	})();
	const text = [
		opts.heading,
		'',
		...(opts.intro ? [opts.intro, ''] : []),
		...(opts.button ? [`${opts.button.label}: ${opts.button.href}`, ...(opts.note ? [opts.note] : []), ''] : []),
		...opts.blocks.flatMap((b) => [`${b.key ? `${b.key}: ` : ''}${b.line}`, ...(b.href ? [`${b.linkText ?? 'Open'}: ${b.href}`] : []), '']),
		'--',
		footer,
		`Email settings: ${settings}`,
		...(opts.unsubUrl ? [`Stop these emails: ${opts.unsubUrl}`] : []),
		`boardapp, ${host}`
	].join('\n');
	const preheader = opts.intro ?? opts.blocks[0]?.line ?? opts.heading;
	const rows = opts.blocks
		.map((b, i) => {
			const badge = b.key
				? `<span style="display:inline-block;font:600 12px/1.4 ${MONO};color:${C.accent};background:#eeecfd;border-radius:5px;padding:2px 7px;margin:0 8px 2px 0;white-space:nowrap">${esc(b.key)}</span>`
				: '';
			const link = b.href ? `<a href="${esc(b.href)}" style="font:600 13px/1.4 ${FONT};color:${C.accent};text-decoration:none;white-space:nowrap">${esc(b.linkText ?? 'Open')}</a>` : '';
			const top = i === 0 && !opts.button && !opts.intro ? '' : `border-top:1px solid ${C.rule};`;
			return `<tr><td style="${top}padding:12px 0;font:15px/1.5 ${FONT};color:${C.ink}">${badge}${esc(b.line)}</td><td align="right" valign="top" style="${top}padding:12px 0 12px 16px">${link}</td></tr>`;
		})
		.join('');
	const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(opts.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(clean(preheader, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:28px 16px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 16px"><a href="${esc(app)}" style="text-decoration:none"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td valign="middle" style="padding-right:10px"><img src="${esc(app)}/icon-192.png" width="32" height="32" alt="boardapp" style="display:block;border:0;border-radius:8px;background:${C.logo}"></td><td valign="middle" style="font:700 19px/1 ${FONT};color:${C.ink};letter-spacing:-0.01em">boardapp</td></tr></table></a></td></tr>
<tr><td style="background:#ffffff;border:1px solid ${C.rule};border-top:4px solid ${C.logo};border-radius:12px;padding:28px 28px 20px">
<h1 style="margin:0 0 ${opts.intro ? 12 : 20}px;font:700 21px/1.3 ${FONT};color:${C.ink};letter-spacing:-0.01em">${esc(opts.heading)}</h1>
${opts.intro ? `<p style="margin:0 0 20px;font:15px/1.6 ${FONT};color:${C.muted}">${esc(opts.intro)}</p>` : ''}
${opts.button ? button(opts.button.href, opts.button.label) : ''}
${opts.note ? `<p style="margin:4px 0 16px;font:13px/1.5 ${FONT};color:${C.faint}">${esc(opts.note)}</p>` : ''}
${opts.button && opts.showLink ? `<p style="margin:0 0 16px;font:12px/1.5 ${FONT};color:${C.faint};word-break:break-all">If the button does not work, open this link: <a href="${esc(opts.button.href)}" style="color:${C.muted}">${esc(opts.button.href)}</a></p>` : ''}
${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>` : ''}
</td></tr>
<tr><td style="padding:18px 8px 0;font:12px/1.6 ${FONT};color:${C.faint}">
${esc(footer)}<br>
<a href="${esc(settings)}" style="color:${C.muted};text-decoration:underline">Email settings</a>${opts.unsubUrl ? `&nbsp;&nbsp;&nbsp;<a href="${esc(opts.unsubUrl)}" style="color:${C.muted};text-decoration:underline">Stop these emails</a>` : ''}<br>
<span style="color:${C.faint}">boardapp: boards, backlogs and sprints for your GitHub issues. <a href="${esc(app)}" style="color:${C.faint}">${esc(host)}</a></span>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
	return { subject: clean(opts.subject, 200), text, html };
}

export function renderEventEmail(ev: Pick<NotifyEvent, 'kind' | 'actor' | 'summary' | 'issueKey' | 'spaceKey' | 'number'>, appUrl: string, unsubUrl: string): Rendered {
	const app = appUrl.replace(/\/$/, '');
	const line = `${ev.actor} ${clean(ev.summary)}`;
	return layout({
		subject: `[${ev.issueKey}] ${line}`,
		heading: line,
		button: { href: app + itemUrl(ev), label: `Open ${ev.issueKey}` },
		blocks: [],
		appUrl,
		unsubUrl
	});
}

export interface DigestRow {
	issueKey: string;
	spaceKey: string | null;
	actor: string;
	summary: string;
	burst: number;
	route: string | null;
}

export function renderDigest(rows: DigestRow[], appUrl: string, unsubUrl: string, more = 0): Rendered {
	const app = appUrl.replace(/\/$/, '');
	const total = rows.length + more;
	return layout({
		subject: `Your boardapp digest: ${total} unread ${total === 1 ? 'update' : 'updates'}`,
		heading: 'Your daily digest',
		intro: `${total} unread ${total === 1 ? 'update' : 'updates'} from your inbox since the last digest.`,
		button: { href: `${app}/for-you`, label: 'Open your inbox' },
		blocks: [
			...rows.map((r) => ({
				key: r.issueKey,
				line: `${r.actor} ${clean(r.summary)}${r.burst > 1 ? ` (${r.burst} times)` : ''}`,
				href: r.spaceKey ? (r.route ? `${app}/s/${r.spaceKey}/item/${r.route}` : `${app}/s/${r.spaceKey}/board`) : undefined,
				linkText: 'Open'
			})),
			...(more ? [{ line: `And ${more} more in your inbox.` }] : [])
		],
		appUrl,
		unsubUrl,
		footer: 'You get this digest because you turned it on in your boardapp email settings.'
	});
}

export function renderConfirm(address: string, confirmUrl: string, appUrl: string): Rendered {
	return layout({
		subject: 'Confirm your email for boardapp',
		heading: 'Confirm your email address',
		intro: `Someone signed in to boardapp asked to send notifications to ${address}. If that was you, confirm below. If not, ignore this message and nothing more will be sent.`,
		button: { href: confirmUrl, label: 'Confirm my email' },
		note: 'The link works for two days.',
		showLink: true,
		blocks: [],
		appUrl,
		footer: 'You get this one message because this address was typed into boardapp.'
	});
}

/* ---------------- sending ---------------- */

export interface OutgoingMail extends Rendered {
	to: string;
	userId: string | null;
	kind: 'immediate' | 'digest' | 'filter' | 'confirm';
	/** For List-Unsubscribe (the API endpoint, one-click). */
	unsubscribeApiUrl?: string;
}

export type SendOutcome = 'sent' | 'failed' | 'limited';

/** Send one message with the configured provider and record it. `limited` means the provider said slow down (stop the batch). */
export async function sendMail(env: Env, m: OutgoingMail, now = Date.now()): Promise<SendOutcome> {
	const st = mailStatus(env);
	if (!st.available || !st.provider) return 'failed';
	let outcome: SendOutcome = 'sent';
	const headers: Record<string, string> = {};
	if (m.unsubscribeApiUrl) {
		headers['List-Unsubscribe'] = `<${m.unsubscribeApiUrl}>`;
		headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
	}
	if (st.provider === 'brevo') {
		try {
			const res = await fetch(BREVO_URL, {
				method: 'POST',
				headers: { 'api-key': env.BREVO_API_KEY!, accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'boardapp' },
				body: JSON.stringify({
					sender: senderOf(env.MAIL_FROM!),
					to: [{ email: m.to }],
					subject: m.subject,
					textContent: m.text,
					htmlContent: m.html,
					...(Object.keys(headers).length ? { headers } : {})
				})
			});
			outcome = res.ok ? 'sent' : res.status === 429 ? 'limited' : 'failed';
			if (!res.ok) console.warn('mail: brevo answered', res.status);
		} catch {
			outcome = 'failed';
		}
	}
	if (st.provider === 'resend') {
		try {
			const res = await fetch(RESEND_URL, {
				method: 'POST',
				headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'boardapp' },
				body: JSON.stringify({ from: env.MAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html, headers })
			});
			outcome = res.ok ? 'sent' : res.status === 429 ? 'limited' : 'failed';
			if (!res.ok) console.warn('mail: resend answered', res.status);
		} catch {
			outcome = 'failed';
		}
	}
	const keepBodies = st.provider === 'log';
	await env.DB.prepare(
		'insert into email_messages (id, user_id, to_addr, kind, subject, text_body, html_body, provider, status, created_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)'
	)
		.bind(crypto.randomUUID(), m.userId, m.to, m.kind, m.subject, keepBodies ? m.text : null, keepBodies ? m.html : null, st.provider, outcome === 'sent' ? 'sent' : 'failed', new Date(now).toISOString())
		.run();
	return outcome;
}

export function appUrl(env: Env): string {
	return env.APP_URL.replace(/\/$/, '');
}

export async function unsubscribeLinks(env: Env, userId: string, scope: string, now = Date.now()): Promise<{ page: string; api: string }> {
	const t = await signMailToken(env, { u: userId, p: 'unsub', s: scope }, UNSUB_DAYS, now);
	return { page: `${appUrl(env)}/email/unsubscribe?token=${t}`, api: `${appUrl(env)}/api/email/unsubscribe?token=${t}` };
}

export async function confirmLink(env: Env, userId: string, address: string, now = Date.now()): Promise<string> {
	const t = await signMailToken(env, { u: userId, p: 'confirm', a: address }, CONFIRM_DAYS, now);
	return `${appUrl(env)}/email/confirm?token=${t}`;
}

/* ---------------- settings rows ---------------- */

export interface EmailRow {
	user_id: string;
	address: string | null;
	verified_at: string | null;
	confirm_sent_at: string | null;
	enabled: number;
	events: string;
	digest: number;
	digest_hour: number;
	time_zone: string;
	last_digest_at: string | null;
}

export const EMAIL_COLUMNS = 'user_id, address, verified_at, confirm_sent_at, enabled, events, digest, digest_hour, time_zone, last_digest_at';

export function parseEvents(json: string): EmailEvent[] {
	try {
		const v = JSON.parse(json) as unknown;
		return Array.isArray(v) ? v.filter((x): x is EmailEvent => EmailEvent.safeParse(x).success) : [];
	} catch {
		return [];
	}
}

export function toSettings(env: Env, r: EmailRow | null): EmailSettings {
	const st = mailStatus(env);
	return {
		available: st.available,
		provider: st.provider,
		reason: st.reason,
		address: r?.address ?? null,
		verified: !!r?.verified_at && !!r.address,
		enabled: r ? !!r.enabled : true,
		events: r ? parseEvents(r.events) : ['assigned', 'mentioned', 'status_changed'],
		digest: r ? !!r.digest : false,
		digestHour: r?.digest_hour ?? 8,
		timeZone: r?.time_zone ?? 'UTC'
	};
}

/** Messages each user was sent in the last hour (immediate and filter mail count; confirmations and digests do not). */
async function sentLastHour(env: Env, userIds: string[], now: number): Promise<Map<string, number>> {
	if (!userIds.length) return new Map();
	const ph = userIds.map((_, i) => `?${i + 2}`).join(', ');
	const r = await env.DB.prepare(
		`select user_id, count(*) as n from email_messages where created_at > ?1 and kind in ('immediate', 'filter') and user_id in (${ph}) group by user_id`
	)
		.bind(new Date(now - 3600_000).toISOString(), ...userIds)
		.all<{ user_id: string; n: number }>();
	return new Map(r.results.map((x) => [x.user_id, x.n]));
}

/**
 * Immediate emails for one notification event, to the users who just got a new inbox row for it (folded repeats
 * stay quiet). Status changes mail only people who watch the item. Returns how many were sent.
 */
export async function emailForEvent(env: Env, ev: NotifyEvent, users: { id: string; login: string }[], watchers: string[], now = Date.now(), max = MAX_PER_EVENT): Promise<number> {
	if (!mailStatus(env).available || !users.length || max <= 0) return 0;
	const kind = EmailEvent.safeParse(ev.kind);
	if (!kind.success) return 0;
	let audience = users;
	if (kind.data === 'status_changed') {
		const w = new Set(watchers.map((x) => x.toLowerCase()));
		audience = users.filter((u) => w.has(u.login.toLowerCase()));
	}
	if (!audience.length) return 0;
	const ph = audience.map((_, i) => `?${i + 1}`).join(', ');
	const rows = (await env.DB.prepare(`select ${EMAIL_COLUMNS} from email_settings where user_id in (${ph}) and enabled = 1 and verified_at is not null and address is not null`)
		.bind(...audience.map((u) => u.id))
		.all<EmailRow>()).results.filter((r) => parseEvents(r.events).includes(kind.data));
	if (!rows.length) return 0;
	const counts = await sentLastHour(env, rows.map((r) => r.user_id), now);
	let sent = 0;
	for (const r of rows) {
		if (sent >= Math.min(max, MAX_PER_EVENT)) break;
		if ((counts.get(r.user_id) ?? 0) >= MAX_PER_USER_HOUR) continue;
		const links = await unsubscribeLinks(env, r.user_id, 'all', now);
		const out = await sendMail(env, { ...renderEventEmail(ev, appUrl(env), links.page), to: r.address!, userId: r.user_id, kind: 'immediate', unsubscribeApiUrl: links.api }, now);
		if (out === 'limited') break;
		if (out === 'sent') sent++;
	}
	return sent;
}

/** Is a daily digest due for this row now (its local hour reached, none sent yet on that local day)? */
export function digestDue(r: Pick<EmailRow, 'digest_hour' | 'time_zone' | 'last_digest_at'>, now: number): boolean {
	const cur = localParts(now, r.time_zone);
	if (cur.hour < r.digest_hour) return false;
	if (!r.last_digest_at) return true;
	return localParts(r.last_digest_at, r.time_zone).ymd < cur.ymd;
}

const DIGEST_ROWS = 25;

/** Daily digests that are due (hourly cron). Returns how many were sent; `budget` caps sends for this run. */
export async function runDigests(env: Env, now = Date.now(), budget = MAX_PER_RUN): Promise<{ sent: number; limited: boolean }> {
	if (!mailStatus(env).available) return { sent: 0, limited: false };
	const rows = (await env.DB.prepare(`select ${EMAIL_COLUMNS} from email_settings where digest = 1 and enabled = 1 and verified_at is not null and address is not null limit 500`)
		.all<EmailRow>()).results.filter((r) => digestDue(r, now));
	let sent = 0;
	for (const r of rows) {
		if (sent >= budget) break;
		const since = r.last_digest_at && Date.parse(r.last_digest_at) > now - 7 * 86400_000 ? r.last_digest_at : new Date(now - 86400_000).toISOString();
		const notes = (await env.DB.prepare(
			`select n.issue_key, n.actor_login, n.summary, n.burst_count, n.kind, s.key as space_key from notifications n left join spaces s on s.id = n.space_id
			  where n.user_id = ?1 and n.read_at is null and n.created_at > ?2 order by n.created_at desc limit ${DIGEST_ROWS + 1}`
		)
			.bind(r.user_id, since)
			.all<{ issue_key: string; actor_login: string; summary: string; burst_count: number; kind: string; space_key: string | null }>()).results;
		const stamp = env.DB.prepare('update email_settings set last_digest_at = ?1 where user_id = ?2').bind(new Date(now).toISOString(), r.user_id);
		if (!notes.length) {
			await stamp.run();
			continue;
		}
		let more = 0;
		if (notes.length > DIGEST_ROWS) {
			const c = await env.DB.prepare('select count(*) as n from notifications where user_id = ?1 and read_at is null and created_at > ?2').bind(r.user_id, since).first<{ n: number }>();
			more = (c?.n ?? notes.length) - DIGEST_ROWS;
		}
		const digestRows: DigestRow[] = notes.slice(0, DIGEST_ROWS).map((n) => ({
			issueKey: n.issue_key,
			spaceKey: n.space_key,
			actor: n.actor_login,
			summary: n.summary,
			burst: n.burst_count,
			route: n.kind === 'sprint_started' || n.kind === 'sprint_completed' ? null : (routeFromKey(n.issue_key) || null)
		}));
		const links = await unsubscribeLinks(env, r.user_id, 'digest', now);
		const out = await sendMail(env, { ...renderDigest(digestRows, appUrl(env), links.page, more), to: r.address!, userId: r.user_id, kind: 'digest', unsubscribeApiUrl: links.api }, now);
		if (out === 'limited') return { sent, limited: true };
		if (out === 'sent') {
			sent++;
			await stamp.run();
		}
	}
	return { sent, limited: false };
}

/** Apply an unsubscribe scope for a user. Returns false when the scope names nothing of theirs. */
export async function applyUnsubscribe(env: Env, userId: string, scope: string): Promise<boolean> {
	if (scope === 'all') {
		await env.DB.prepare("update email_settings set enabled = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where user_id = ?1").bind(userId).run();
		return true;
	}
	if (scope === 'digest') {
		await env.DB.prepare("update email_settings set digest = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') where user_id = ?1").bind(userId).run();
		return true;
	}
	const m = /^sub:(.+)$/.exec(scope);
	if (m) {
		await env.DB.prepare('delete from filter_subscriptions where id = ?1 and user_id = ?2').bind(m[1], userId).run();
		return true;
	}
	return false;
}
