import { TICKET_LIMITS, type TicketDetail, type TicketForm, type TicketSummary } from '@boardapp/shared/tickets';
import { MockError, type MockServer } from '../mock/mockServer';
import { ME } from '../mock/seed';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type Ticket = TicketDetail & { sid: string; token: string };

/**
 * Customer tickets in mock mode. Off like a real copy, unless sessionStorage has boardapp-mock-tickets = 1.
 * The APP space then has an open form (mock-form-0001) and one ticket. Changes survive a reload within the tab.
 */
const STORE = 'boardapp-mock-ticket-db';
const TOKEN = 'mock-ticket-token-0000000000000000000000001';
const seed = (): { forms: Record<string, TicketForm>; tickets: Ticket[] } => ({
	forms: { sp_app: { id: 'mock-form-0001', name: 'Acme support', intro: 'Tell us what went wrong. We answer on weekdays.', open: true } },
	tickets: [
		{
			sid: 'sp_app',
			token: TOKEN,
			id: 'tk_1',
			subject: 'The export file is empty',
			customerName: 'Dana',
			customerEmail: 'dana@example.com',
			state: 'open',
			itemId: null,
			waiting: true,
			createdAt: '2026-12-08T09:00:00.000Z',
			updatedAt: '2026-12-08T09:00:00.000Z',
			messages: [{ id: 'm1', from: 'customer', login: null, text: 'I exported my list and the file has no rows.\nIt worked last week.', at: '2026-12-08T09:00:00.000Z' }]
		}
	]
});

export function installTicketMock(server: MockServer): void {
	const r = server.routes as unknown as Record<string, Route>;
	const db = (() => {
		try {
			return JSON.parse(sessionStorage.getItem(STORE) ?? 'null') ?? seed();
		} catch {
			return seed();
		}
	})() as ReturnType<typeof seed>;
	const save = () => {
		try {
			sessionStorage.setItem(STORE, JSON.stringify(db));
		} catch {
			/* storage blocked: kept for this page only */
		}
	};
	const on = () => {
		if (!server.tickets) throw new MockError(404, 'not_found', 'Tickets are off on this copy of boardapp');
	};
	const team = (sid: string, admin = false) => {
		on();
		const s = server.st(sid);
		server.write(s);
		if (admin) server.admin(s);
		return s;
	};
	const find = (sid: string, tid: string) => {
		const t = db.tickets.find((x) => x.id === tid && x.sid === sid);
		if (!t) throw new MockError(404, 'not_found', 'Ticket not found');
		return t;
	};
	const detail = ({ sid: _sid, token: _token, ...t }: Ticket): TicketDetail => structuredClone(t);
	const summary = (t: Ticket): TicketSummary => {
		const { messages: _m, customerEmail: _e, ...s } = detail(t);
		return s;
	};
	const add = (t: Ticket, from: 'customer' | 'team', text: string) => {
		const at = new Date().toISOString();
		t.messages.push({ id: crypto.randomUUID(), from, login: from === 'team' ? ME.login : null, text, at });
		t.waiting = from === 'customer';
		if (from === 'customer') t.state = 'open';
		t.updatedAt = at;
		save();
	};
	const form = (fid: string) => {
		const e = Object.entries(db.forms).find(([, f]) => f.id === fid && f.open);
		if (!server.tickets || !e) throw new MockError(404, 'not_found', 'This form is not open');
		return { sid: e[0], ...e[1] };
	};
	const byToken = (token: string) => {
		on();
		const t = db.tickets.find((x) => x.token === token);
		if (!t) throw new MockError(404, 'not_found', 'This link does not open a ticket. It may have been deleted.');
		return t;
	};
	const customer = (t: Ticket) => ({
		team: db.forms[t.sid]!.name,
		subject: t.subject,
		state: t.state,
		createdAt: t.createdAt,
		messages: t.messages.map((m) => ({ from: m.from, text: m.text, at: m.at }))
	});

	r['GET /spaces/:sid/ticket-form'] = ({ params }) => (team(params.sid!), { form: structuredClone(db.forms[params.sid!] ?? null) });
	r['PUT /spaces/:sid/ticket-form'] = ({ params, body }) => {
		team(params.sid!, true);
		const f = (db.forms[params.sid!] = { id: db.forms[params.sid!]?.id ?? 'mock-form-0002', ...body });
		save();
		return { form: structuredClone(f) };
	};
	r['GET /spaces/:sid/tickets'] = ({ params, query }) => {
		team(params.sid!);
		const f = query.filter ?? 'open';
		const all = db.tickets.filter((t) => t.sid === params.sid && (f === 'closed' ? t.state === 'closed' : t.state === 'open' && (f !== 'unlinked' || !t.itemId)));
		all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		const from = Number(query.cursor ?? 0);
		const next = from + TICKET_LIMITS.page;
		return { tickets: all.slice(from, next).map(summary), cursor: next < all.length ? String(next) : null };
	};
	r['GET /spaces/:sid/tickets/:tid'] = ({ params }) => (team(params.sid!), detail(find(params.sid!, params.tid!)));
	r['PATCH /spaces/:sid/tickets/:tid'] = ({ params, body }) => {
		const s = team(params.sid!);
		const t = find(params.sid!, params.tid!);
		if (body.itemId && !s.items.some((i) => i.id === body.itemId)) throw new MockError(404, 'not_found', 'Item not found');
		if (body.itemId !== undefined) t.itemId = body.itemId;
		if (body.state) t.state = body.state;
		t.updatedAt = new Date().toISOString();
		save();
		return detail(t);
	};
	r['POST /spaces/:sid/tickets/:tid/messages'] = ({ params, body }) => {
		team(params.sid!);
		const t = find(params.sid!, params.tid!);
		add(t, 'team', body.text);
		return detail(t);
	};
	r['DELETE /spaces/:sid/tickets/:tid'] = ({ params }) => {
		team(params.sid!, true);
		const t = find(params.sid!, params.tid!);
		db.tickets.splice(db.tickets.indexOf(t), 1);
		save();
		return null;
	};

	r['GET /support/forms/:fid'] = ({ params }) => {
		const f = form(params.fid!);
		return { name: f.name, intro: f.intro };
	};
	r['POST /support/forms/:fid/tickets'] = ({ params, body }) => {
		const f = form(params.fid!);
		const token = (crypto.randomUUID() + crypto.randomUUID()).slice(0, 43);
		if (body.website) return { token };
		const at = new Date().toISOString();
		const t: Ticket = { sid: f.sid, token, id: crypto.randomUUID(), subject: body.subject, customerName: body.name || null, customerEmail: body.email || null, state: 'open', itemId: null, waiting: true, createdAt: at, updatedAt: at, messages: [] };
		db.tickets.push(t);
		add(t, 'customer', body.text);
		return { token };
	};
	r['POST /support/ticket'] = ({ body }) => customer(byToken(body.token));
	r['POST /support/ticket/messages'] = ({ body }) => {
		const t = byToken(body.token);
		add(t, 'customer', body.text);
		return customer(t);
	};
}
