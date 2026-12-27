/**
 * Customer tickets (optional, off unless the deployer sets TICKETS=on): people without a GitHub account write to the
 * team through a form, and the team links each ticket to an issue in the space. Tickets live in the deployer's D1.
 * The customer's view (CustomerTicket) never names the issue, the repository, the space or a team member.
 */
import { z } from 'zod';

export const TICKET_LIMITS = {
	subject: 150,
	text: 5000,
	name: 80,
	email: 254,
	/** Messages in one ticket, both sides together. */
	messages: 200,
	/** Customer messages in a row without an answer from the team. */
	unanswered: 10,
	/** New tickets per form in an hour, from everyone together. */
	perHour: 60,
	/** Open tickets a form can hold; past this it stops taking new ones until the team closes or deletes some. */
	open: 1000,
	/** Tickets per page of the team's list. */
	page: 50
} as const;

/** Days after closing until a ticket is deleted for good (the Worker's daily cleanup). */
export const TICKET_KEEP_DAYS = 180;

const Text = z.string().trim().min(1).max(TICKET_LIMITS.text);
/** 32 random bytes, base64url: the only key to a ticket for its customer. Stored as a hash. */
export const TicketToken = z.string().regex(/^[\w-]{43}$/);
const FormId = z.string().regex(/^[\w-]{10,40}$/);

export const TicketForm = z.object({
	id: FormId,
	/** What customers see as the sender of answers, for example "Acme support". */
	name: z.string().trim().min(1).max(TICKET_LIMITS.name),
	intro: z.string().trim().max(500),
	open: z.boolean()
});
export type TicketForm = z.infer<typeof TicketForm>;

export const TicketState = z.enum(['open', 'closed']);

/** A row of the team's list. */
export const TicketSummary = z.object({
	id: z.string(),
	subject: z.string(),
	customerName: z.string().nullable(),
	state: TicketState,
	/** The linked issue (node id), or null while the ticket has none. */
	itemId: z.string().nullable(),
	/** The customer wrote last: the team has something to answer. */
	waiting: z.boolean(),
	createdAt: z.string(),
	updatedAt: z.string()
});
export type TicketSummary = z.infer<typeof TicketSummary>;

export const TicketDetail = TicketSummary.extend({
	customerEmail: z.string().nullable(),
	messages: z.array(z.object({ id: z.string(), from: z.enum(['customer', 'team']), login: z.string().nullable(), text: z.string(), at: z.string() }))
});
export type TicketDetail = z.infer<typeof TicketDetail>;

/** What the customer gets with their private link. */
export const CustomerTicket = z.object({
	team: z.string(),
	subject: z.string(),
	state: TicketState,
	createdAt: z.string(),
	messages: z.array(z.object({ from: z.enum(['customer', 'team']), text: z.string(), at: z.string() }))
});
export type CustomerTicket = z.infer<typeof CustomerTicket>;

export const TicketFilter = z.enum(['open', 'unlinked', 'closed']);
export type TicketFilter = z.infer<typeof TicketFilter>;

const none = z.object({}).strict();
const Sid = z.object({ sid: z.string() });
const Tid = z.object({ sid: z.string(), tid: z.string() });

export const ticketRouteShapes = {
	/* The team: people who can change the space. */
	'GET /spaces/:sid/ticket-form': { params: Sid, query: none, body: none, response: z.object({ form: TicketForm.nullable() }) },
	'PUT /spaces/:sid/ticket-form': { params: Sid, query: none, body: TicketForm.omit({ id: true }).strict(), response: z.object({ form: TicketForm.nullable() }) },
	'GET /spaces/:sid/tickets': {
		params: Sid,
		query: z.object({ filter: TicketFilter.default('open'), cursor: z.string().max(100).optional() }),
		body: none,
		response: z.object({ tickets: z.array(TicketSummary), cursor: z.string().nullable() })
	},
	'GET /spaces/:sid/tickets/:tid': { params: Tid, query: none, body: none, response: TicketDetail },
	'PATCH /spaces/:sid/tickets/:tid': {
		params: Tid,
		query: none,
		body: z.object({ state: TicketState.optional(), itemId: z.string().min(1).max(200).nullable().optional() }).strict(),
		response: TicketDetail
	},
	'POST /spaces/:sid/tickets/:tid/messages': { params: Tid, query: none, body: z.object({ text: Text }).strict(), response: TicketDetail },
	'DELETE /spaces/:sid/tickets/:tid': { params: Tid, query: none, body: none, response: z.null() },

	/* The customer: no account. The token travels in the body, never in an address the server sees. */
	'GET /support/forms/:fid': { params: z.object({ fid: FormId }), query: none, body: none, response: z.object({ name: z.string(), intro: z.string() }) },
	'POST /support/forms/:fid/tickets': {
		params: z.object({ fid: FormId }),
		query: none,
		body: z
			.object({
				subject: z.string().trim().min(1).max(TICKET_LIMITS.subject),
				text: Text,
				name: z.string().trim().max(TICKET_LIMITS.name).default(''),
				email: z.union([z.literal(''), z.string().trim().max(TICKET_LIMITS.email).email()]).default(''),
				/** A field people never see; a filled one marks a bot. */
				website: z.string().max(500).default('')
			})
			.strict(),
		response: z.object({ token: TicketToken })
	},
	'POST /support/ticket': { params: none, query: none, body: z.object({ token: TicketToken }).strict(), response: CustomerTicket },
	'POST /support/ticket/messages': { params: none, query: none, body: z.object({ token: TicketToken, text: Text }).strict(), response: CustomerTicket }
} as const;
