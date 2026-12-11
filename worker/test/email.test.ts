import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import {
	digestDue,
	emailForEvent,
	esc,
	localParts,
	mailStatus,
	MAX_PER_USER_HOUR,
	readMailToken,
	senderOf,
	renderConfirm,
	renderDigest,
	renderEventEmail,
	runDigests,
	signMailToken
} from '../src/email';
import { hourly, runFilterSubscriptions, subscriptionDue } from '../src/cron';
import { notify, type NotifyEvent } from '../src/notify';
import { issue, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

const uniq = (p: string) => `${p}${Math.floor(Math.random() * 1e8)}`;
const E = env as unknown as Record<string, string | undefined>;
const saved = { MAIL_PROVIDER: E.MAIL_PROVIDER, RESEND_API_KEY: E.RESEND_API_KEY, BREVO_API_KEY: E.BREVO_API_KEY, MAIL_FROM: E.MAIL_FROM, DEV_MODE: E.DEV_MODE };

beforeEach(() => {
	E.MAIL_PROVIDER = 'log';
	E.DEV_MODE = '1';
});
afterEach(() => {
	Object.assign(E, saved);
	vi.unstubAllGlobals();
});

async function messages(userId: string) {
	return (await env.DB.prepare('select kind, to_addr, subject, text_body, html_body, provider, status from email_messages where user_id = ?1 order by created_at').bind(userId).all<{
		kind: string;
		to_addr: string;
		subject: string;
		text_body: string | null;
		html_body: string | null;
		provider: string;
		status: string;
	}>()).results;
}

/** A user with a confirmed address and the given email settings. */
async function verifiedUser(login: string, opts: { events?: string[]; digest?: boolean; hour?: number; tz?: string } = {}) {
	const u = await signIn(login);
	await env.DB.prepare('insert into email_settings (user_id, address, verified_at, events, digest, digest_hour, time_zone) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
		.bind(u.userId, `${login}@example.com`, new Date().toISOString(), JSON.stringify(opts.events ?? ['assigned', 'mentioned', 'status_changed']), opts.digest ? 1 : 0, opts.hour ?? 8, opts.tz ?? 'UTC')
		.run();
	return u;
}

describe('provider settings', () => {
	it('log needs DEV_MODE; resend needs a key and a sender; anything else is off with a reason', () => {
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'log', DEV_MODE: '1' })).toEqual({ available: true, provider: 'log', reason: null });
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'log', DEV_MODE: undefined }).available).toBe(false);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'resend', RESEND_API_KEY: undefined }).reason).toMatch(/no Resend API key/);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x', MAIL_FROM: undefined }).reason).toMatch(/MAIL_FROM/);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x', MAIL_FROM: 'a <a@b.co>' }).provider).toBe('resend');
		// Brevo: the same rules, plus a sender that is really an address.
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: undefined }).reason).toMatch(/no Brevo API key/);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'Brevo', BREVO_API_KEY: 'xkeysib-x', MAIL_FROM: undefined }).reason).toMatch(/MAIL_FROM/);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-x', MAIL_FROM: 'boardapp' }).reason).toMatch(/not an email address/);
		expect(mailStatus({ ...env, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-x', MAIL_FROM: 'notify@b.co' }).provider).toBe('brevo');
		expect(mailStatus({ ...env, MAIL_PROVIDER: undefined }).reason).toMatch(/not set up/);
	});
});

describe('signed tokens', () => {
	it('round-trips, refuses tampering, the wrong purpose and expiry', async () => {
		const t = await signMailToken(env, { u: 'user-1', p: 'unsub', s: 'all' }, 1);
		expect(await readMailToken(env, t, 'unsub')).toMatchObject({ u: 'user-1', s: 'all' });
		expect(await readMailToken(env, t, 'confirm')).toBeNull();
		const [body, sig] = t.split('.');
		const forged = btoa(JSON.stringify({ u: 'user-2', p: 'unsub', s: 'all', x: 9e9 })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
		expect(await readMailToken(env, `${forged}.${sig}`, 'unsub')).toBeNull();
		expect(await readMailToken(env, `${body}.${sig!.slice(0, -2)}AA`, 'unsub')).toBeNull();
		expect(await readMailToken(env, t, 'unsub', Date.now() + 2 * 86400_000)).toBeNull();
		expect(await readMailToken(env, 'garbage', 'unsub')).toBeNull();
	});
});

describe('time zones and digest timing', () => {
	it('local hour and date follow the zone', () => {
		const at = Date.UTC(2026, 11, 9, 20, 30); // 02:00 next day in Kolkata
		expect(localParts(at, 'Asia/Kolkata')).toEqual({ ymd: '2026-12-10', hour: 2, weekday: 4 });
		expect(localParts(at, 'UTC').hour).toBe(20);
		expect(localParts(at, 'Not/AZone').hour).toBe(20);
	});
	it('a digest is due once its hour is reached and none went out that local day', () => {
		const now = Date.UTC(2026, 11, 9, 9, 0);
		expect(digestDue({ digest_hour: 8, time_zone: 'UTC', last_digest_at: null }, now)).toBe(true);
		expect(digestDue({ digest_hour: 10, time_zone: 'UTC', last_digest_at: null }, now)).toBe(false);
		expect(digestDue({ digest_hour: 8, time_zone: 'UTC', last_digest_at: new Date(Date.UTC(2026, 11, 9, 8, 0)).toISOString() }, now)).toBe(false);
		expect(digestDue({ digest_hour: 8, time_zone: 'UTC', last_digest_at: new Date(Date.UTC(2026, 11, 8, 8, 0)).toISOString() }, now)).toBe(true);
	});
});

describe('rendering', () => {
	it('every email carries the brand: logo and name, a button for the main action, preview text and the footer links', () => {
		const app = 'https://board.example';
		const c = renderConfirm('ann@example.com', `${app}/email/confirm?token=t.1`, app);
		expect(c.html).toContain(`<img src="${app}/icon-192.png" width="32" height="32" alt="boardapp"`);
		expect(c.html).toMatch(/>boardapp<\/td>/);
		expect(c.html).toMatch(new RegExp(`<a href="${app}/email/confirm\\?token=t\\.1"[^>]*>Confirm my email</a>`));
		expect(c.html).toContain('If the button does not work, open this link');
		expect(c.html).toMatch(/<div style="display:none[^"]*">Someone signed in to boardapp asked/);
		expect(c.html).toContain(`<a href="${app}/settings/notifications"`);
		expect(c.text).toContain(`Confirm my email: ${app}/email/confirm?token=t.1`);
		const d = renderDigest([{ issueKey: 'APP-1', spaceKey: 'APP', actor: 'riya-k', summary: 'moved APP-1 to Done', burst: 1, route: '1' }], app, `${app}/email/unsubscribe?token=u`);
		expect(d.html).toMatch(/>APP-1<\/span>riya-k moved APP-1 to Done/);
		expect(d.html).toContain('>Open your inbox</a>');
		expect(d.html).toContain('>Stop these emails</a>');
	});

	it('escapes HTML, keeps our wording, links the item and the unsubscribe page, and scrubs token-shaped text', () => {
		const r = renderEventEmail(
			{ kind: 'assigned', actor: 'riya-k', summary: 'assigned you APP-3: <b>Fix</b> gho_abcdefghijklmnop', issueKey: 'APP-3', spaceKey: 'APP', number: 3 },
			'https://board.example',
			'https://board.example/email/unsubscribe?token=abc.def'
		);
		expect(r.subject).toBe('[APP-3] riya-k assigned you APP-3: <b>Fix</b> [redacted]');
		expect(r.html).toContain('&lt;b&gt;Fix&lt;/b&gt;');
		expect(r.html).not.toContain('<b>Fix');
		expect(r.text).toContain('Open APP-3: https://board.example/s/APP/item/3');
		expect(r.text).toContain('Stop these emails: https://board.example/email/unsubscribe?token=abc.def');
		expect(r.html).not.toMatch(/gho_/);
		expect(esc(`"'&`)).toBe('&quot;&#39;&amp;');
	});
});

describe('settings, confirmation and the dev mail catcher', () => {
	it('a new address gets one confirmation mail; the link confirms it; changing the address needs a new confirmation', async () => {
		const u = await signIn(uniq('em'));
		let res = await call('/api/me/email', { cookie: u.cookie });
		expect(await res.json()).toMatchObject({ available: true, provider: 'log', address: null, verified: false, events: ['assigned', 'mentioned', 'status_changed'] });
		const body = { address: 'me@example.com', enabled: true, events: ['assigned'], digest: true, digestHour: 9, timeZone: 'Asia/Kolkata' };
		res = await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json(body) });
		expect(await res.json()).toMatchObject({ address: 'me@example.com', verified: false, digest: true, digestHour: 9, timeZone: 'Asia/Kolkata' });
		const sent = await messages(u.userId);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({ kind: 'confirm', to_addr: 'me@example.com', provider: 'log', status: 'sent' });
		const token = /email\/confirm\?token=([\w.-]+)/.exec(sent[0]!.text_body!)![1]!;
		// Saving again without a change sends nothing; asking again within 10 minutes is refused.
		await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json(body) });
		expect(await messages(u.userId)).toHaveLength(1);
		expect((await call('/api/me/email/confirm-again', { method: 'POST', cookie: u.cookie })).status).toBe(429);
		// Confirm works without a session.
		res = await call('/api/email/confirm', { method: 'POST', body: json({ token }) });
		expect(await res.json()).toEqual({ ok: true, address: 'me@example.com' });
		expect(await (await call('/api/me/email', { cookie: u.cookie })).json()).toMatchObject({ verified: true });
		// A new address drops the confirmation; the old link no longer matches.
		await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json({ ...body, address: 'other@example.com' }) });
		expect(await (await call('/api/me/email', { cookie: u.cookie })).json()).toMatchObject({ verified: false, address: 'other@example.com' });
		expect((await call('/api/email/confirm', { method: 'POST', body: json({ token }) })).status).toBe(400);
	});

	it('refuses bad addresses and unknown time zones', async () => {
		const u = await signIn(uniq('em'));
		const base = { enabled: true, events: [], digest: false, digestHour: 8, timeZone: 'UTC' };
		expect((await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json({ ...base, address: 'not an address' }) })).status).toBe(400);
		expect((await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json({ ...base, address: 'a@b.co', timeZone: 'Mars/Base' }) })).status).toBe(400);
	});

	it('the settings say why email is off', async () => {
		E.MAIL_PROVIDER = 'resend';
		E.RESEND_API_KEY = undefined;
		const u = await signIn(uniq('em'));
		expect(await (await call('/api/me/email', { cookie: u.cookie })).json()).toMatchObject({ available: false, reason: expect.stringMatching(/Resend API key/) });
		await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json({ address: 'x@example.com', enabled: true, events: [], digest: false, digestHour: 8, timeZone: 'UTC' }) });
		expect(await messages(u.userId)).toHaveLength(0);
	});

	it('/dev/mail lists log mail in DEV_MODE only', async () => {
		const u = await signIn(uniq('em'));
		await call('/api/me/email', { method: 'PUT', cookie: u.cookie, body: json({ address: 'dev@example.com', enabled: true, events: [], digest: false, digestHour: 8, timeZone: 'UTC' }) });
		const list = (await (await call('/api/dev/mail', { cookie: u.cookie })).json()) as { messages: { to: string; subject: string; html: string }[] };
		expect(list.messages.find((m) => m.to === 'dev@example.com')).toMatchObject({ subject: 'Confirm your email for boardapp' });
		E.DEV_MODE = undefined;
		expect((await call('/api/dev/mail', { cookie: u.cookie })).status).toBe(404);
		expect((await call('/api/dev/mail', { method: 'DELETE', cookie: u.cookie })).status).toBe(404);
	});
});

describe('immediate emails', () => {
	const ev = (sid: string, iid: string, actor: string, over: Partial<NotifyEvent>): NotifyEvent => ({
		kind: 'assigned',
		spaceId: sid,
		spaceKey: 'APP',
		issueId: iid,
		issueKey: 'APP-5',
		number: 5,
		actor,
		summary: 'assigned you APP-5: Tidy the release notes',
		...over
	});

	it('assigned and mentioned mail the people they name; folded repeats stay quiet', async () => {
		const actor = uniq('act');
		await signIn(actor);
		const bobLogin = uniq('bob');
		const bob = await verifiedUser(bobLogin);
		const sid = await seedSpace(bob.userId);
		const iid = uniq('I_');
		const t0 = Date.now();
		await notify(env, ev(sid, iid, actor, { targets: [bobLogin] }), { now: t0, push: async () => 0 });
		await notify(env, ev(sid, iid, actor, { targets: [bobLogin] }), { now: t0 + 1000, push: async () => 0 });
		await notify(env, ev(sid, iid, actor, { kind: 'mentioned', targets: [bobLogin], summary: 'mentioned you in a comment on APP-5' }), { now: t0 + 2000, push: async () => 0 });
		const sent = await messages(bob.userId);
		expect(sent.map((m) => m.kind)).toEqual(['immediate', 'immediate']);
		expect(sent[0]!.subject).toBe(`[APP-5] ${actor} assigned you APP-5: Tidy the release notes`);
		expect(sent[0]!.text_body).toMatch(/\/email\/unsubscribe\?token=/);
		expect(sent[0]!.text_body).not.toMatch(/gho_/);
	});

	it('status changes mail watchers only, and only for events the person chose', async () => {
		const actor = uniq('act');
		await signIn(actor);
		const watcher = await verifiedUser(uniq('w'));
		const assigneeLogin = uniq('as');
		const assignee = await verifiedUser(assigneeLogin);
		const picky = await verifiedUser(uniq('pk'), { events: ['assigned'] });
		const sid = await seedSpace(watcher.userId);
		const iid = uniq('I_');
		for (const u of [watcher, picky]) await env.DB.prepare('insert into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(u.userId, sid, iid).run();
		await notify(env, ev(sid, iid, actor, { kind: 'status_changed', summary: 'moved APP-5 to Done', assignees: [assigneeLogin] }), { push: async () => 0, access: async () => true });
		expect((await messages(watcher.userId)).map((m) => m.kind)).toEqual(['immediate']);
		expect(await messages(assignee.userId)).toHaveLength(0); // on the item, but not watching
		expect(await messages(picky.userId)).toHaveLength(0); // watching, but status mail is off
	});

	it(`at most ${MAX_PER_USER_HOUR} immediate mails a user per hour`, async () => {
		const actor = uniq('act');
		const bobLogin = uniq('bob');
		const bob = await verifiedUser(bobLogin);
		const sid = await seedSpace(bob.userId);
		const t0 = Date.now();
		for (let i = 0; i < MAX_PER_USER_HOUR + 3; i++) await emailForEvent(env, ev(sid, uniq('I_'), actor, {}), [{ id: bob.userId, login: bobLogin }], [], t0 + i);
		expect(await messages(bob.userId)).toHaveLength(MAX_PER_USER_HOUR);
	});

	it('Resend: Bearer key, our sender, text and HTML, one-click unsubscribe headers; a 429 stops the batch', async () => {
		E.MAIL_PROVIDER = 'resend';
		E.RESEND_API_KEY = 're_test_key';
		E.MAIL_FROM = 'boardapp <notify@board.example>';
		const sent: { auth: string | null; body: Record<string, unknown> }[] = [];
		const gh = mockGitHub().on('POST', 'api.resend.com/emails', { id: 'em_1' }, new Response('{}', { status: 429 }));
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(input as RequestInfo, init);
			if (req.url.startsWith('https://api.resend.com/')) sent.push({ auth: req.headers.get('authorization'), body: (await req.clone().json()) as Record<string, unknown> });
			return inner(input, init);
		});
		const actor = uniq('act');
		const a = await verifiedUser(uniq('ra'));
		const b = await verifiedUser(uniq('rb'));
		const c = await verifiedUser(uniq('rc'));
		const sid = await seedSpace(a.userId);
		const users = [a, b, c].map((u, i) => ({ id: u.userId, login: `x${i}` }));
		const n = await emailForEvent(env, ev(sid, uniq('I_'), actor, {}), users, []);
		expect(n).toBe(1);
		expect(sent).toHaveLength(2); // the third is not tried after the 429
		expect(sent[0]!.auth).toBe('Bearer re_test_key');
		expect(sent[0]!.body).toMatchObject({ from: 'boardapp <notify@board.example>', subject: expect.stringContaining('[APP-5]'), text: expect.any(String), html: expect.stringContaining('<!doctype html>') });
		const headers = sent[0]!.body.headers as Record<string, string>;
		expect(headers['List-Unsubscribe']).toMatch(/^<http:\/\/localhost:8787\/api\/email\/unsubscribe\?token=[\w.-]+>$/);
		expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
		// Resend mail keeps no bodies in D1; the refused one is recorded as failed.
		const rows = (await Promise.all([a, b, c].map((u) => messages(u.userId)))).flat();
		expect(rows.map((m) => m.status).sort()).toEqual(['failed', 'sent']);
		expect(rows.every((m) => m.provider === 'resend' && m.text_body === null && m.html_body === null)).toBe(true);
	});
});

describe('Brevo', () => {
	const ev = (sid: string, iid: string, actor: string, over: Partial<NotifyEvent>): NotifyEvent => ({
		kind: 'assigned',
		spaceId: sid,
		spaceKey: 'APP',
		issueId: iid,
		issueKey: 'APP-5',
		number: 5,
		actor,
		summary: 'assigned you APP-5: Tidy the release notes',
		...over
	});

	it('reads the sender as a name and an address', () => {
		expect(senderOf('boardapp <notify@board.example>')).toEqual({ name: 'boardapp', email: 'notify@board.example' });
		expect(senderOf('"Board App" <notify@board.example>')).toEqual({ name: 'Board App', email: 'notify@board.example' });
		expect(senderOf('notify@board.example')).toEqual({ email: 'notify@board.example' });
		expect(senderOf('boardapp')).toBeNull();
		expect(senderOf('a <b>')).toBeNull();
	});

	it('posts with the api-key header, our sender, text and HTML and one-click unsubscribe headers; a 429 stops the batch', async () => {
		E.MAIL_PROVIDER = 'brevo';
		E.BREVO_API_KEY = 'xkeysib-test';
		E.MAIL_FROM = 'boardapp <notify@board.example>';
		const sent: { key: string | null; auth: string | null; body: Record<string, unknown> }[] = [];
		const gh = mockGitHub().on('POST', 'api.brevo.com/v3/smtp/email', new Response('{"messageId":"<m1@smtp-relay>"}', { status: 201 }), new Response('{}', { status: 429 }));
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(input as RequestInfo, init);
			if (req.url.startsWith('https://api.brevo.com/')) sent.push({ key: req.headers.get('api-key'), auth: req.headers.get('authorization'), body: (await req.clone().json()) as Record<string, unknown> });
			return inner(input, init);
		});
		const actor = uniq('act');
		const a = await verifiedUser(uniq('ba'));
		const b = await verifiedUser(uniq('bb'));
		const c = await verifiedUser(uniq('bc'));
		const sid = await seedSpace(a.userId);
		const users = [a, b, c].map((u, i) => ({ id: u.userId, login: `y${i}` }));
		const n = await emailForEvent(env, ev(sid, uniq('I_'), actor, {}), users, []);
		expect(n).toBe(1);
		expect(sent).toHaveLength(2); // the third is not tried after the 429
		expect(sent[0]!.key).toBe('xkeysib-test');
		expect(sent[0]!.auth).toBeNull();
		expect(sent[0]!.body).toMatchObject({
			sender: { name: 'boardapp', email: 'notify@board.example' },
			to: [{ email: expect.stringContaining('@') }],
			subject: expect.stringContaining('[APP-5]'),
			textContent: expect.any(String),
			htmlContent: expect.stringContaining('<!doctype html>')
		});
		const headers = sent[0]!.body.headers as Record<string, string>;
		expect(headers['List-Unsubscribe']).toMatch(/^<http:\/\/localhost:8787\/api\/email\/unsubscribe\?token=[\w.-]+>$/);
		expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
		// No bodies kept in D1, as with Resend; the refused one is recorded as failed.
		const rows = (await Promise.all([a, b, c].map((u) => messages(u.userId)))).flat();
		expect(rows.map((m) => m.status).sort()).toEqual(['failed', 'sent']);
		expect(rows.every((m) => m.provider === 'brevo' && m.text_body === null && m.html_body === null)).toBe(true);
	});

	it('a refused key (401) fails the message without stopping the batch', async () => {
		E.MAIL_PROVIDER = 'brevo';
		E.BREVO_API_KEY = 'xkeysib-bad';
		E.MAIL_FROM = 'notify@board.example';
		mockGitHub().on('POST', 'api.brevo.com/v3/smtp/email', new Response('{"code":"unauthorized"}', { status: 401 }));
		const a = await verifiedUser(uniq('bd'));
		const b = await verifiedUser(uniq('be'));
		const sid = await seedSpace(a.userId);
		const n = await emailForEvent(env, ev(sid, uniq('I_'), uniq('act'), {}), [a, b].map((u, i) => ({ id: u.userId, login: `z${i}` })), []);
		expect(n).toBe(0);
		const rows = (await Promise.all([a, b].map((u) => messages(u.userId)))).flat();
		expect(rows.map((m) => m.status)).toEqual(['failed', 'failed']);
	});
});

describe('unsubscribe', () => {
	it('one-click POST with the token in the URL and no CSRF header; JSON from our page; bad tokens refused', async () => {
		const u = await verifiedUser(uniq('un'), { digest: true });
		const t = await signMailToken(env, { u: u.userId, p: 'unsub', s: 'digest' }, 1);
		let res = await call(`/api/email/unsubscribe?token=${t}`, { method: 'POST', csrf: false, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
		expect(await res.json()).toEqual({ ok: true, scope: 'digest' });
		let r = await env.DB.prepare('select enabled, digest from email_settings where user_id = ?1').bind(u.userId).first();
		expect(r).toEqual({ enabled: 1, digest: 0 });
		const all = await signMailToken(env, { u: u.userId, p: 'unsub', s: 'all' }, 1);
		res = await call('/api/email/unsubscribe', { method: 'POST', body: json({ token: all }) });
		expect(res.status).toBe(200);
		r = await env.DB.prepare('select enabled from email_settings where user_id = ?1').bind(u.userId).first();
		expect(r).toEqual({ enabled: 0 });
		expect((await call('/api/email/unsubscribe?token=nope.nope', { method: 'POST', csrf: false })).status).toBe(400);
		const confirmToken = await signMailToken(env, { u: u.userId, p: 'confirm', a: 'x@y.co' }, 1);
		expect((await call(`/api/email/unsubscribe?token=${confirmToken}`, { method: 'POST', csrf: false })).status).toBe(400);
	});
});

describe('daily digest (hourly cron)', () => {
	it('sends unread updates once per local day at the chosen hour, then waits for the next day', async () => {
		const login = uniq('dg');
		const u = await verifiedUser(login, { digest: true, hour: 9, tz: 'Asia/Kolkata' });
		const sid = await seedSpace(u.userId);
		const now = Date.UTC(2026, 11, 9, 4, 0); // 09:30 in Kolkata
		for (const [i, s] of ['moved APP-1 to Done', 'commented on APP-2'].entries())
			await env.DB.prepare(
				"insert into notifications (id, user_id, space_id, issue_node_id, issue_key, kind, actor_login, summary, created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, 'commented', 'riya-k', ?6, ?7, ?7)"
			)
				.bind(uniq('n'), u.userId, sid, uniq('I_'), `APP-${i + 1}`, s, new Date(now - 3600_000).toISOString())
				.run();
		// Too early (08:30 local): nothing.
		await runDigests(env, now - 3600_000);
		expect(await messages(u.userId)).toHaveLength(0);
		const r = await hourly(env, now);
		expect(r.digests).toBeGreaterThanOrEqual(1);
		const sent = await messages(u.userId);
		expect(sent).toHaveLength(1);
		expect(sent[0]!.subject).toBe('Your boardapp digest: 2 unread updates');
		expect(sent[0]!.text_body).toContain('APP-1: riya-k moved APP-1 to Done');
		expect(sent[0]!.text_body).toContain('/s/APP/item/2');
		await runDigests(env, now + 3600_000);
		expect(await messages(u.userId)).toHaveLength(1);
		await runDigests(env, now + 86400_000); // next day, nothing unread since: no mail, but stamped
		expect(await messages(u.userId)).toHaveLength(1);
	});
});

describe('filter email subscriptions', () => {
	async function filterFor(userId: string, query: string, name = uniq('Filter ')) {
		const id = uniq('F_');
		await env.DB.prepare('insert into saved_filters (id, user_id, name, query) values (?1, ?2, ?3, ?4)').bind(id, userId, name, query).run();
		return id;
	}

	it('create, list and delete; board views, other people\'s filters and weekly without a day are refused', async () => {
		const u = await signIn(uniq('fs'));
		const other = await signIn(uniq('fo'));
		const mine = await filterFor(u.userId, 'status = Done', 'Done things');
		const view = await filterFor(u.userId, '?prio=pr_high');
		const theirs = await filterFor(other.userId, 'status = Done');
		const post = (b: unknown) => call('/api/me/filter-subscriptions', { method: 'POST', cookie: u.cookie, body: json(b) });
		const base = { frequency: 'daily', hour: 7, timeZone: 'Europe/Berlin' };
		expect((await post({ ...base, filterId: view })).status).toBe(400);
		expect((await post({ ...base, filterId: theirs })).status).toBe(404);
		expect((await post({ ...base, filterId: mine, frequency: 'weekly' })).status).toBe(400);
		expect((await post({ ...base, filterId: mine, timeZone: 'Nowhere/Land' })).status).toBe(400);
		const created = (await (await post({ ...base, filterId: mine, frequency: 'weekly', weekday: 1 })).json()) as { id: string };
		const list = async (cookie: string) => ((await (await call('/api/me/filter-subscriptions', { cookie })).json()) as { subscriptions: unknown[] }).subscriptions;
		expect(await list(u.cookie)).toEqual([{ id: created.id, filterId: mine, filterName: 'Done things', frequency: 'weekly', hour: 7, weekday: 1, timeZone: 'Europe/Berlin', lastSentAt: null }]);
		await call(`/api/me/filter-subscriptions/${created.id}`, { method: 'DELETE', cookie: other.cookie });
		expect(await list(u.cookie)).toHaveLength(1); // someone else cannot delete it
		await call(`/api/me/filter-subscriptions/${created.id}`, { method: 'DELETE', cookie: u.cookie });
		expect(await list(u.cookie)).toHaveLength(0);
	});

	it('due daily at the hour, weekly on the day, once per local day', () => {
		const mon9 = Date.UTC(2026, 11, 7, 9, 0); // a Monday
		const d = (o: Partial<Parameters<typeof subscriptionDue>[0]>) => subscriptionDue({ frequency: 'daily', hour: 9, weekday: null, time_zone: 'UTC', last_sent_at: null, ...o }, mon9);
		expect(d({})).toBe(true);
		expect(d({ hour: 10 })).toBe(false);
		expect(d({ frequency: 'weekly', weekday: 1 })).toBe(true);
		expect(d({ frequency: 'weekly', weekday: 2 })).toBe(false);
		expect(d({ last_sent_at: new Date(mon9 - 86400_000).toISOString() })).toBe(true);
		expect(d({ hour: 8, last_sent_at: new Date(mon9 - 30 * 60_000).toISOString() })).toBe(false);
	});

	it('the hourly run searches with the subscriber\'s own token and mails the results with an unsubscribe link for that subscription', async () => {
		const u = await verifiedUser(uniq('sub'));
		const sid = await seedSpace(u.userId);
		const fid = await filterFor(u.userId, 'status = "In Progress"', 'Busy work');
		await env.DB.prepare('update saved_filters set space_id = ?1 where id = ?2').bind(sid, fid).run();
		const subId = uniq('fs');
		await env.DB.prepare("insert into filter_subscriptions (id, user_id, filter_id, frequency, hour, time_zone) values (?1, ?2, ?3, 'daily', 0, 'UTC')").bind(subId, u.userId, fid).run();
		const row = await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>();
		const hit = (n: number) => ({
			__typename: 'Issue',
			...issue(n),
			assignees: { nodes: [] },
			projectItems: {
				nodes: [
					{
						id: `PVTI_${n}`,
						project: { id: row!.project_node_id },
						fieldValues: { nodes: [{ __typename: 'ProjectV2ItemFieldSingleSelectValue', optionId: 'st_prog', name: 'In Progress', field: { id: 'F_status', name: 'Status' } }] }
					}
				]
			}
		});
		const ids = (c: unknown) => (c as { variables: { ids: string[] } }).variables.ids;
		const gh = mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ids(c).map((id) => ({ id })) }))
			.graphql('ReposById', (c) => ({ nodes: ids(c).map((id) => ({ id, nameWithOwner: 'acme/web' })) }))
			.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [hit(4)] } });
		const auth: string[] = [];
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			auth.push(new Request(input as RequestInfo, init).headers.get('authorization') ?? '');
			return inner(input, init);
		});
		expect(await runFilterSubscriptions(env, Date.now())).toBeGreaterThanOrEqual(1);
		expect(auth.length).toBeGreaterThan(0);
		expect(auth.every((a) => a.endsWith('gho_test'))).toBe(true);
		const m = (await messages(u.userId)).find((x) => x.kind === 'filter')!;
		expect(m.subject).toBe('Busy work: 1 work item');
		expect(m.text_body).toContain('APP-4: ');
		expect(m.text_body).toMatch(/Stop these emails: http:\/\/localhost:8787\/email\/unsubscribe\?token=/);
		const token = /unsubscribe\?token=([\w.-]+)/.exec(m.text_body!)![1]!;
		expect(await readMailToken(env, token, 'unsub')).toMatchObject({ s: `sub:${subId}` });
		expect(await env.DB.prepare('select last_sent_at from filter_subscriptions where id = ?1').bind(subId).first()).toEqual({ last_sent_at: expect.any(String) });
		// The subscription's own unsubscribe link removes only it.
		await call(`/api/email/unsubscribe?token=${token}`, { method: 'POST', csrf: false });
		expect(await env.DB.prepare('select id from filter_subscriptions where id = ?1').bind(subId).first()).toBeNull();
	});

	it('no live sign-in: nothing is sent and the subscription says why', async () => {
		const u = await verifiedUser(uniq('ns'));
		await env.DB.prepare("update sessions set revoked_at = '2026-01-01T00:00:00Z' where user_id = ?1").bind(u.userId).run();
		const fid = await filterFor(u.userId, 'status = Done');
		const subId = uniq('fs');
		await env.DB.prepare("insert into filter_subscriptions (id, user_id, filter_id, frequency, hour, time_zone) values (?1, ?2, ?3, 'daily', 0, 'UTC')").bind(subId, u.userId, fid).run();
		await runFilterSubscriptions(env, Date.now());
		expect(await messages(u.userId)).toHaveLength(0);
		expect(await env.DB.prepare('select last_error from filter_subscriptions where id = ?1').bind(subId).first()).toEqual({ last_error: expect.stringMatching(/No active sign-in/) });
	});
});
