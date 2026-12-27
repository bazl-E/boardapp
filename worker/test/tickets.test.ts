import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TICKET_KEEP_DAYS, TICKET_LIMITS, type CustomerTicket, type TicketDetail, type TicketForm, type TicketSummary } from '@boardapp/shared/tickets';
import { cleanup } from '../src/index';
import { memoryLimiter } from '../src/ratelimit';
import { issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

const e = env as { TICKETS?: string };
beforeEach(() => {
	e.TICKETS = 'on';
	memoryLimiter.reset();
});
afterEach(() => {
	delete e.TICKETS;
	vi.unstubAllGlobals();
});

/** GitHub as someone who may administer, only change, or only read the Project. */
const as = (role: 'admin' | 'write' | 'read', issues: unknown[] = []) => {
	const p = project();
	return mockGitHub().graphql('Space', {
		project: { ...p, viewerCanUpdate: role !== 'read', repositories: { nodes: p.repositories.nodes.map((r) => ({ ...r, viewerPermission: role === 'admin' ? 'ADMIN' : 'WRITE' })) } },
		issues
	});
};

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	as('admin');
	const res = await call(`/api/spaces/${sid}/ticket-form`, { cookie, method: 'PUT', body: json({ name: 'Acme support', intro: 'Tell us what went wrong.', open: true }) });
	expect(res.status).toBe(200);
	const { form } = (await res.json()) as { form: TicketForm };
	return { cookie, sid, form };
}
const send = (fid: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
	call(`/api/support/forms/${fid}/tickets`, { method: 'POST', headers, body: json({ subject: 'Cannot log in', text: 'It says error 7.', name: 'Dana', email: 'dana@example.com', ...extra }) });
const sent = async (fid: string, extra: Record<string, unknown> = {}) => ((await (await send(fid, extra)).json()) as { token: string }).token;
const read = (token: string) => call('/api/support/ticket', { method: 'POST', body: json({ token }) });
const write = (token: string, text: string) => call('/api/support/ticket/messages', { method: 'POST', body: json({ token, text }) });
const list = async (sid: string, cookie: string, q = '') => ((await (await call(`/api/spaces/${sid}/tickets${q}`, { cookie })).json()) as { tickets: TicketSummary[]; cursor: string | null });

describe('customer tickets: off by default', () => {
	it('without TICKETS=on every route is a 404, also for tickets that already exist, and /me says so', async () => {
		const { cookie, sid, form } = await setup();
		const token = await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		for (const v of [undefined, '', 'off', '1', 'true']) {
			if (v === undefined) delete e.TICKETS;
			else e.TICKETS = v;
			memoryLimiter.reset();
			as('admin');
			const tries = [
				call(`/api/spaces/${sid}/ticket-form`, { cookie }),
				call(`/api/spaces/${sid}/ticket-form`, { cookie, method: 'PUT', body: json({ name: 'A', intro: '', open: true }) }),
				call(`/api/spaces/${sid}/tickets`, { cookie }),
				call(`/api/spaces/${sid}/tickets/${tid}`, { cookie }),
				call(`/api/spaces/${sid}/tickets/${tid}`, { cookie, method: 'PATCH', body: json({ state: 'closed' }) }),
				call(`/api/spaces/${sid}/tickets/${tid}/messages`, { cookie, method: 'POST', body: json({ text: 'Hi' }) }),
				call(`/api/spaces/${sid}/tickets/${tid}`, { cookie, method: 'DELETE' }),
				call(`/api/support/forms/${form.id}`),
				send(form.id),
				read(token),
				write(token, 'Hello?')
			];
			for (const r of await Promise.all(tries)) expect(r.status).toBe(404);
		}
		mockGitHub().on('GET', '/user/orgs?per_page=100', []);
		expect(await (await call('/api/me', { cookie })).json()).toMatchObject({ tickets: false });
		e.TICKETS = 'on';
		expect(await (await call('/api/me', { cookie })).json()).toMatchObject({ tickets: true });
	});
});

describe('customer tickets: the customer', () => {
	it('sends the form without an account, reads the ticket with the link, and gets the answer from the team, not from a person', async () => {
		const { cookie, sid, form } = await setup();
		expect(await (await call(`/api/support/forms/${form.id}`)).json()).toEqual({ name: 'Acme support', intro: 'Tell us what went wrong.' });
		const token = await sent(form.id);
		const [t] = (await list(sid, cookie)).tickets;
		expect(t).toMatchObject({ subject: 'Cannot log in', customerName: 'Dana', state: 'open', itemId: null, waiting: true });
		await call(`/api/spaces/${sid}/tickets/${t!.id}/messages`, { cookie, method: 'POST', body: json({ text: 'Which browser?' }) });
		as('admin', [issue(7)]);
		expect((await call(`/api/spaces/${sid}/tickets/${t!.id}`, { cookie, method: 'PATCH', body: json({ itemId: 'I_7' }) })).status).toBe(200);

		const text = await (await read(token)).text();
		const v = JSON.parse(text) as CustomerTicket;
		expect(v.messages.map((m) => [m.from, m.text])).toEqual([
			['customer', 'It says error 7.'],
			['team', 'Which browser?']
		]);
		expect(Object.keys(v).sort()).toEqual(['createdAt', 'messages', 'state', 'subject', 'team']);
		// Nothing about GitHub, the space or who answered; nor the email back to whoever holds the link.
		for (const secret of ['alice', 'I_7', 'acme/web', 'Issue 7', 'APP', sid, t!.id, 'dana@example.com']) expect(text).not.toContain(secret);
	});

	it('the token is stored only as a hash, and a wrong one opens nothing', async () => {
		const { form } = await setup();
		const token = await sent(form.id);
		const rows = JSON.stringify((await env.DB.prepare('select * from tickets').all()).results);
		expect(rows).not.toContain(token);
		expect((await read('A'.repeat(43))).status).toBe(404);
		expect((await read('short')).status).toBe(400);
	});

	it('one customer never sees the ticket of another', async () => {
		const { form } = await setup();
		const a = await sent(form.id, { subject: 'First', text: 'from A' });
		const b = await sent(form.id, { subject: 'Second', text: 'from B' });
		expect(await (await read(a)).text()).not.toContain('from B');
		await write(b, 'more from B');
		expect(((await (await read(a)).json()) as CustomerTicket).messages).toHaveLength(1);
	});

	it('writing again opens a closed ticket again', async () => {
		const { cookie, sid, form } = await setup();
		const token = await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie, method: 'PATCH', body: json({ state: 'closed' }) });
		expect(((await (await read(token)).json()) as CustomerTicket).state).toBe('closed');
		expect((await write(token, 'Still broken')).status).toBe(200);
		expect((await list(sid, cookie)).tickets[0]).toMatchObject({ id: tid, state: 'open', waiting: true });
		expect(await env.DB.prepare('select closed_at from tickets where id = ?1').bind(tid).first('closed_at')).toBeNull();
	});

	it('a form that is off, or was never there, answers the same', async () => {
		const { cookie, sid, form } = await setup();
		await call(`/api/spaces/${sid}/ticket-form`, { cookie, method: 'PUT', body: json({ name: 'Acme support', intro: '', open: false }) });
		const closed = await call(`/api/support/forms/${form.id}`);
		const unknown = await call('/api/support/forms/AAAAAAAAAAAAAAAA');
		expect([closed.status, unknown.status]).toEqual([404, 404]);
		expect(await closed.text()).toBe(await unknown.text());
		expect((await send(form.id)).status).toBe(404);
	});
});

describe('customer tickets: abuse', () => {
	it('a few messages a minute per address; another address still gets through', async () => {
		const { form } = await setup();
		const from = (ip: string) => send(form.id, {}, { 'cf-connecting-ip': ip });
		for (let i = 0; i < 5; i++) expect((await from('192.0.2.1')).status).toBe(200);
		const r = await from('192.0.2.1');
		expect(r.status).toBe(429);
		expect(r.headers.get('retry-after')).toBeTruthy();
		expect((await from('192.0.2.2')).status).toBe(200);
	});

	it('a bot that fills the hidden field gets a normal answer and leaves nothing behind', async () => {
		const { cookie, sid, form } = await setup();
		const r = await send(form.id, { website: 'https://spam.example' });
		expect(r.status).toBe(200);
		expect((await list(sid, cookie)).tickets).toEqual([]);
	});

	it('a form takes a limited number of tickets an hour, also when they arrive together', async () => {
		const { sid, form } = await setup();
		const now = new Date().toISOString();
		await env.DB.batch(
			Array.from({ length: TICKET_LIMITS.perHour - 1 }, (_, i) =>
				env.DB.prepare("insert into tickets (id, space_id, token_hash, subject, created_at, updated_at) values (?1, ?2, ?1, 'x', ?3, ?3)").bind(`${sid}-${i}`, sid, now)
			)
		);
		const got = (await Promise.all([1, 2, 3].map(() => send(form.id)))).map((r) => r.status).sort();
		expect(got).toEqual([200, 429, 429]);
	});

	it('a customer can write ten times without an answer, then waits; an answer lets them write again', async () => {
		const { cookie, sid, form } = await setup();
		const token = await sent(form.id);
		for (let i = 1; i < TICKET_LIMITS.unanswered; i++) expect((await write(token, `More ${i}`)).status).toBe(200);
		expect((await write(token, 'One too many')).status).toBe(409);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		await new Promise((r) => setTimeout(r, 5));
		await call(`/api/spaces/${sid}/tickets/${tid}/messages`, { cookie, method: 'POST', body: json({ text: 'Looking' }) });
		await new Promise((r) => setTimeout(r, 5));
		expect((await write(token, 'Thanks')).status).toBe(200);
	});

	it('refuses long text and bad addresses, and needs the request header a foreign site cannot send', async () => {
		const { form } = await setup();
		expect((await send(form.id, { text: 'x'.repeat(TICKET_LIMITS.text + 1) })).status).toBe(400);
		expect((await send(form.id, { email: 'not an address' })).status).toBe(400);
		const r = await call(`/api/support/forms/${form.id}/tickets`, { method: 'POST', csrf: false, body: json({ subject: 'a', text: 'b' }) });
		expect(r.status).toBe(403);
	});
});

describe('customer tickets: the team', () => {
	it('someone who can only read the Project (any GitHub user, when it is public) sees no ticket', async () => {
		const { cookie, sid, form } = await setup();
		await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		as('read');
		const { cookie: reader } = await signIn('mallory');
		for (const r of [
			await call(`/api/spaces/${sid}/ticket-form`, { cookie: reader }),
			await call(`/api/spaces/${sid}/tickets`, { cookie: reader }),
			await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie: reader }),
			await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie: reader, method: 'PATCH', body: json({ state: 'closed' }) }),
			await call(`/api/spaces/${sid}/tickets/${tid}/messages`, { cookie: reader, method: 'POST', body: json({ text: 'hi' }) }),
			await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie: reader, method: 'DELETE' })
		])
			expect(r.status).toBe(403);
		expect((await call(`/api/spaces/${sid}/tickets`)).status).toBe(401);
	});

	it('members answer; only admins open the form or delete', async () => {
		const { cookie, sid, form } = await setup();
		await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		as('write');
		const { cookie: bob } = await signIn('bob');
		const d = (await (await call(`/api/spaces/${sid}/tickets/${tid}/messages`, { cookie: bob, method: 'POST', body: json({ text: 'Hello' }) })).json()) as TicketDetail;
		expect(d).toMatchObject({ waiting: false, customerEmail: 'dana@example.com' });
		expect(d.messages.at(-1)).toMatchObject({ from: 'team', login: 'bob', text: 'Hello' });
		expect((await call(`/api/spaces/${sid}/ticket-form`, { cookie: bob, method: 'PUT', body: json({ name: 'X', intro: '', open: true }) })).status).toBe(403);
		expect((await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie: bob, method: 'DELETE' })).status).toBe(403);
		as('admin');
		expect((await call(`/api/spaces/${sid}/tickets/${tid}`, { cookie, method: 'DELETE' })).status).toBe(204);
		expect(await env.DB.prepare('select count(*) as n from ticket_messages where ticket_id = ?1').bind(tid).first('n')).toBe(0);
	});

	it('a ticket of another space is not found, whatever the id', async () => {
		const a = await setup();
		await sent(a.form.id);
		const tid = (await list(a.sid, a.cookie)).tickets[0]!.id;
		const b = await setup('bob');
		expect((await call(`/api/spaces/${b.sid}/tickets/${tid}`, { cookie: b.cookie })).status).toBe(404);
		expect((await call(`/api/spaces/${b.sid}/tickets/${tid}`, { cookie: b.cookie, method: 'PATCH', body: json({ state: 'closed' }) })).status).toBe(404);
		expect((await call(`/api/spaces/${b.sid}/tickets/${tid}/messages`, { cookie: b.cookie, method: 'POST', body: json({ text: 'x' }) })).status).toBe(404);
		expect((await call(`/api/spaces/${b.sid}/tickets/${tid}`, { cookie: b.cookie, method: 'DELETE' })).status).toBe(404);
	});

	it('links only an issue of this space that the person can open; the filter shows tickets without one', async () => {
		const { cookie, sid, form } = await setup();
		await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		const link = (itemId: string | null) => call(`/api/spaces/${sid}/tickets/${tid}`, { cookie, method: 'PATCH', body: json({ itemId }) });
		as('admin', [null]);
		expect((await link('I_404')).status).toBe(404);
		as('admin', [{ ...issue(8), projectItems: { nodes: [] } }]);
		expect((await link('I_8')).status).toBe(404);
		expect((await list(sid, cookie, '?filter=unlinked')).tickets).toHaveLength(1);
		as('admin', [issue(7)]);
		expect(await (await link('I_7')).json()).toMatchObject({ itemId: 'I_7' });
		expect((await list(sid, cookie, '?filter=unlinked')).tickets).toEqual([]);
		expect(await (await link(null)).json()).toMatchObject({ itemId: null });
	});

	it('pages through a long list without missing or repeating a ticket', async () => {
		const { cookie, sid } = await setup();
		await env.DB.batch(
			Array.from({ length: TICKET_LIMITS.page + 5 }, (_, i) =>
				env.DB.prepare("insert into tickets (id, space_id, token_hash, subject, created_at, updated_at) values (?1, ?2, ?1, 'x', ?3, ?3)").bind(`${sid}-${i}`, sid, `2026-12-0${1 + (i % 3)}T00:00:00.000Z`)
			)
		);
		const one = await list(sid, cookie);
		const two = await list(sid, cookie, `?cursor=${encodeURIComponent(one.cursor!)}`);
		expect(two.cursor).toBeNull();
		expect(new Set([...one.tickets, ...two.tickets].map((t) => t.id)).size).toBe(TICKET_LIMITS.page + 5);
	});
});

describe('customer tickets: what is kept', () => {
	it('closed tickets go after 180 days, open ones stay', async () => {
		const { cookie, sid, form } = await setup();
		await sent(form.id, { subject: 'Old' });
		const old = (await list(sid, cookie)).tickets[0]!.id;
		await call(`/api/spaces/${sid}/tickets/${old}`, { cookie, method: 'PATCH', body: json({ state: 'closed' }) });
		await sent(form.id, { subject: 'Open' });
		const later = (days: number) => cleanup(env as never, new Date(Date.now() + days * 86_400_000));
		// Read from the database: the cleanup of a later day also ends the session.
		const left = async () => (await env.DB.prepare('select subject from tickets where space_id = ?1 order by subject').bind(sid).all<{ subject: string }>()).results.map((r) => r.subject);
		await later(TICKET_KEEP_DAYS - 1);
		expect(await left()).toEqual(['Old', 'Open']);
		await later(TICKET_KEEP_DAYS + 1);
		expect(await left()).toEqual(['Open']);
	});

	it('removing the space deletes its form, tickets and messages; deleting an account takes the name off its answers', async () => {
		const { cookie, sid, form } = await setup('carol');
		await sent(form.id);
		const tid = (await list(sid, cookie)).tickets[0]!.id;
		await call(`/api/spaces/${sid}/tickets/${tid}/messages`, { cookie, method: 'POST', body: json({ text: 'Hi' }) });
		mockGitHub();
		expect((await call('/api/me', { cookie, method: 'DELETE', body: json({ confirm: true }) })).status).toBe(204);
		const m = (await env.DB.prepare('select login, text from ticket_messages where ticket_id = ?1 order by at').bind(tid).all()).results;
		expect(m).toEqual([
			{ login: null, text: 'It says error 7.' },
			{ login: null, text: 'Hi' }
		]);
		await env.DB.prepare('delete from spaces where id = ?1').bind(sid).run();
		for (const table of ['ticket_forms', 'tickets']) expect(await env.DB.prepare(`select count(*) as n from ${table} where space_id = ?1`).bind(sid).first('n')).toBe(0);
		expect(await env.DB.prepare('select count(*) as n from ticket_messages where ticket_id = ?1').bind(tid).first('n')).toBe(0);
	});
});
