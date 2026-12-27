/**
 * Customer tickets (shared/src/tickets.ts). Everything answers 404 unless the deployer set TICKETS=on.
 *
 * Team routes need permission to change the space: a public Project can be read by anyone on GitHub, and customers'
 * messages must not be. Customer routes know one ticket by its secret token and answer with nothing about GitHub.
 * No GitHub token is involved on the customer side, and nothing a customer writes goes to GitHub by itself.
 */
import { TICKET_LIMITS, type CustomerTicket, type TicketDetail, type TicketSummary } from '@boardapp/shared/tickets';
import type { Context } from 'hono';
import { randomToken, sha256Hex } from '../crypto';
import type { AppEnv, Env, Session } from '../env';
import { forbidden, HttpError, invalid, notFound } from '../errors';
import { limitTickets } from '../ratelimit';
import { implement } from '../routes';
import { loadSpace, permissionOf, requireIssue, requireProjectItem } from '../space';

export const ticketsOn = (env: Pick<Env, 'TICKETS'>) => env.TICKETS === 'on';

function requireOn(c: Context<AppEnv>) {
	if (!ticketsOn(c.env)) throw notFound('Tickets are off on this copy of boardapp');
}

async function team(c: Context<AppEnv>, session: Session, sid: string, iids: string[] = []) {
	requireOn(c);
	const s = await loadSpace(c, session, sid, iids);
	const permission = permissionOf(s.project, session);
	if (permission === 'read') throw forbidden('Only people who can change this space can see its tickets');
	return { s, admin: permission === 'admin' };
}

interface TicketRow {
	id: string;
	space_id: string;
	subject: string;
	customer_name: string | null;
	customer_email: string | null;
	state: 'open' | 'closed';
	issue_node_id: string | null;
	waiting: number;
	created_at: string;
	updated_at: string;
}
interface MessageRow {
	id: string;
	sender: 'customer' | 'team';
	login: string | null;
	text: string;
	at: string;
}

const summary = (t: TicketRow): TicketSummary => ({
	id: t.id,
	subject: t.subject,
	customerName: t.customer_name,
	state: t.state,
	itemId: t.issue_node_id,
	waiting: !!t.waiting,
	createdAt: t.created_at,
	updatedAt: t.updated_at
});

async function messagesOf(db: D1Database, id: string): Promise<MessageRow[]> {
	return (await db.prepare('select id, sender, login, text, at from ticket_messages where ticket_id = ?1 order by at, rowid').bind(id).all<MessageRow>()).results;
}

/** A ticket of this space only: an id from another space is not found. */
async function detail(db: D1Database, sid: string, tid: string): Promise<TicketDetail> {
	const t = await db.prepare('select * from tickets where id = ?1 and space_id = ?2').bind(tid, sid).first<TicketRow>();
	if (!t) throw notFound('Ticket not found');
	const messages = (await messagesOf(db, tid)).map((m) => ({ id: m.id, from: m.sender, login: m.login, text: m.text, at: m.at }));
	return { ...summary(t), customerEmail: t.customer_email, messages };
}

/** Adds a message while the ticket is under its limits, in one statement so parallel requests cannot pass them. */
async function addMessage(db: D1Database, tid: string, sender: 'customer' | 'team', login: string | null, text: string): Promise<boolean> {
	const now = new Date().toISOString();
	const r = await db
		.prepare(
			`insert into ticket_messages (id, ticket_id, sender, login, text, at)
			 select ?1, ?2, ?3, ?4, ?5, ?6
			 where (select count(*) from ticket_messages where ticket_id = ?2) < ?7
			   and (?3 = 'team' or (select count(*) from ticket_messages where ticket_id = ?2 and sender = 'customer'
			        and at > coalesce((select max(at) from ticket_messages where ticket_id = ?2 and sender = 'team'), '')) < ?8)`
		)
		.bind(crypto.randomUUID(), tid, sender, login, text, now, TICKET_LIMITS.messages, TICKET_LIMITS.unanswered)
		.run();
	if (!r.meta.changes) return false;
	// A customer who writes again opens the ticket again.
	await db
		.prepare(
			sender === 'customer'
				? "update tickets set waiting = 1, state = 'open', closed_at = null, updated_at = ?2 where id = ?1"
				: 'update tickets set waiting = 0, updated_at = ?2 where id = ?1'
		)
		.bind(tid, now)
		.run();
	return true;
}

/* ---------- the team ---------- */

interface FormRow {
	space_id: string;
	public_id: string;
	name: string;
	intro: string;
	open: number;
}
async function formOf(db: D1Database, sid: string) {
	const f = await db.prepare('select * from ticket_forms where space_id = ?1').bind(sid).first<FormRow>();
	return { form: f ? { id: f.public_id, name: f.name, intro: f.intro, open: !!f.open } : null };
}

implement('GET /spaces/:sid/ticket-form', async (c, { params, session }) => {
	await team(c, session, params.sid);
	return formOf(c.env.DB, params.sid);
});

implement('PUT /spaces/:sid/ticket-form', async (c, { params, body, session }) => {
	const { admin } = await team(c, session, params.sid);
	if (!admin) throw forbidden('Only space admins can change the ticket form');
	await c.env.DB.prepare(
		`insert into ticket_forms (space_id, public_id, name, intro, open) values (?1, ?2, ?3, ?4, ?5)
		 on conflict (space_id) do update set name = excluded.name, intro = excluded.intro, open = excluded.open`
	)
		.bind(params.sid, randomToken(16), body.name, body.intro, body.open ? 1 : 0)
		.run();
	return formOf(c.env.DB, params.sid);
});

implement('GET /spaces/:sid/tickets', async (c, { params, query, session }) => {
	await team(c, session, params.sid);
	const where = { open: "state = 'open'", unlinked: "state = 'open' and issue_node_id is null", closed: "state = 'closed'" }[query.filter];
	// The cursor is the last row's "updated_at id".
	const [at, id] = (query.cursor ?? '').split(' ');
	if (query.cursor && !(at && id)) throw invalid('Invalid cursor');
	const r = await c.env.DB.prepare(
		`select * from tickets where space_id = ?1 and ${where} and (?2 = '' or updated_at < ?2 or (updated_at = ?2 and id > ?3))
		 order by updated_at desc, id limit ?4`
	)
		.bind(params.sid, at ?? '', id ?? '', TICKET_LIMITS.page + 1)
		.all<TicketRow>();
	const rows = r.results.slice(0, TICKET_LIMITS.page);
	const last = rows.at(-1);
	return { tickets: rows.map(summary), cursor: r.results.length > rows.length && last ? `${last.updated_at} ${last.id}` : null };
});

implement('GET /spaces/:sid/tickets/:tid', async (c, { params, session }) => {
	await team(c, session, params.sid);
	return detail(c.env.DB, params.sid, params.tid);
});

implement('PATCH /spaces/:sid/tickets/:tid', async (c, { params, body, session }) => {
	const { s } = await team(c, session, params.sid, body.itemId ? [body.itemId] : []);
	const t = await detail(c.env.DB, params.sid, params.tid);
	// Only an issue this person can open, in this very space.
	if (body.itemId) requireProjectItem(s, requireIssue(s, body.itemId));
	const itemId = body.itemId === undefined ? t.itemId : body.itemId;
	const state = body.state ?? t.state;
	const now = new Date().toISOString();
	await c.env.DB.prepare(
		`update tickets set issue_node_id = ?3, state = ?4, updated_at = ?5,
		 closed_at = case when ?4 = 'open' then null else coalesce(closed_at, ?5) end where id = ?1 and space_id = ?2`
	)
		.bind(params.tid, params.sid, itemId, state, now)
		.run();
	return detail(c.env.DB, params.sid, params.tid);
});

implement('POST /spaces/:sid/tickets/:tid/messages', async (c, { params, body, session }) => {
	await team(c, session, params.sid);
	await detail(c.env.DB, params.sid, params.tid);
	if (!(await addMessage(c.env.DB, params.tid, 'team', session.user.login, body.text))) throw new HttpError(409, 'ticket_full', `A ticket holds ${TICKET_LIMITS.messages} messages at most`);
	return detail(c.env.DB, params.sid, params.tid);
});

implement('DELETE /spaces/:sid/tickets/:tid', async (c, { params, session }) => {
	const { admin } = await team(c, session, params.sid);
	if (!admin) throw forbidden('Only space admins can delete a ticket');
	const r = await c.env.DB.prepare('delete from tickets where id = ?1 and space_id = ?2').bind(params.tid, params.sid).run();
	if (!r.meta.changes) throw notFound('Ticket not found');
	return null;
});

/* ---------- the customer ---------- */

/** An unknown form, a closed one and tickets being off look the same from outside. */
async function openForm(c: Context<AppEnv>, fid: string): Promise<FormRow> {
	const f = ticketsOn(c.env) ? await c.env.DB.prepare('select * from ticket_forms where public_id = ?1 and open = 1').bind(fid).first<FormRow>() : null;
	if (!f) throw notFound('This form is not open');
	return f;
}

implement('GET /support/forms/:fid', async (c, { params }) => {
	const f = await openForm(c, params.fid);
	return { name: f.name, intro: f.intro };
});

implement('POST /support/forms/:fid/tickets', async (c, { params, body }) => {
	await limitTickets(c);
	const f = await openForm(c, params.fid);
	const token = randomToken(32);
	// A bot filled the hidden field: answer as usual and keep nothing.
	if (body.website) return { token };
	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
	const [made] = await c.env.DB.batch([
		c.env.DB.prepare(
			`insert into tickets (id, space_id, token_hash, subject, customer_name, customer_email, created_at, updated_at)
			 select ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7
			 where (select count(*) from tickets where space_id = ?2 and created_at > ?8) < ?9
			   and (select count(*) from tickets where space_id = ?2 and state = 'open') < ?10`
		).bind(id, f.space_id, await sha256Hex(token), body.subject, body.name || null, body.email || null, now, hourAgo, TICKET_LIMITS.perHour, TICKET_LIMITS.open),
		c.env.DB.prepare(
			"insert into ticket_messages (id, ticket_id, sender, text, at) select ?1, id, 'customer', ?3, ?4 from tickets where id = ?2"
		).bind(crypto.randomUUID(), id, body.text, now)
	]);
	if (!made!.meta.changes) throw new HttpError(429, 'form_busy', 'This form is getting too many messages right now. Try again in an hour.', 3600);
	return { token };
});

async function byToken(c: Context<AppEnv>, token: string): Promise<TicketRow & { team: string }> {
	requireOn(c);
	const t = await c.env.DB.prepare('select t.*, f.name as team from tickets t join ticket_forms f on f.space_id = t.space_id where t.token_hash = ?1')
		.bind(await sha256Hex(token))
		.first<TicketRow & { team: string }>();
	if (!t) throw notFound('This link does not open a ticket. It may have been deleted.');
	return t;
}

async function customerView(c: Context<AppEnv>, token: string): Promise<CustomerTicket> {
	const t = await byToken(c, token);
	const messages = (await messagesOf(c.env.DB, t.id)).map((m) => ({ from: m.sender, text: m.text, at: m.at }));
	return { team: t.team, subject: t.subject, state: t.state, createdAt: t.created_at, messages };
}

implement('POST /support/ticket', (c, { body }) => customerView(c, body.token));

implement('POST /support/ticket/messages', async (c, { body }) => {
	await limitTickets(c);
	const t = await byToken(c, body.token);
	if (!(await addMessage(c.env.DB, t.id, 'customer', null, body.text)))
		throw new HttpError(409, 'wait_for_answer', 'This ticket cannot take more messages right now. Wait for an answer from the team.');
	return customerView(c, body.token);
});
