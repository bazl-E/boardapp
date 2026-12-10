import { z } from 'zod';

/**
 * Email notifications (PLATFORM round 4). The provider is a server setting (`MAIL_PROVIDER`): `log` keeps every
 * message in D1 for the dev-only mail catcher at /dev/mail, `resend` sends through Resend's HTTP API. Without a
 * provider (or without its key) email is off and the settings page says so.
 */

/** Events that can send an email at once. Everything else only reaches the inbox and the daily digest. */
export const EmailEvent = z.enum(['assigned', 'mentioned', 'status_changed']);
export type EmailEvent = z.infer<typeof EmailEvent>;

export const EMAIL_EVENTS: { kind: EmailEvent; label: string; hint: string }[] = [
	{ kind: 'assigned', label: 'Assigned to me', hint: 'Someone gives you an item' },
	{ kind: 'mentioned', label: 'Mentions', hint: 'Someone writes @you in a comment or description' },
	{ kind: 'status_changed', label: 'Status changes on items I watch', hint: 'A watched item moves to another status' }
];

/** Plain address check: one @, a dot in the domain, no spaces or angle brackets. */
export const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export const EmailSettings = z.object({
	/** Email can be sent from this server at all. */
	available: z.boolean(),
	provider: z.enum(['log', 'resend', 'brevo']).nullable(),
	/** Why email is off (shown on the settings page), null when available. */
	reason: z.string().nullable(),
	address: z.string().nullable(),
	/** The address was confirmed through the link we sent. Nothing else is ever sent to an unconfirmed address. */
	verified: z.boolean(),
	enabled: z.boolean(),
	events: z.array(EmailEvent),
	digest: z.boolean(),
	digestHour: z.number().int().min(0).max(23),
	timeZone: z.string()
});
export type EmailSettings = z.infer<typeof EmailSettings>;

export const EmailSettingsInput = z.object({
	address: z.string().trim().max(254).regex(EMAIL_RE, 'Not an email address').nullable().optional(),
	enabled: z.boolean(),
	events: z.array(EmailEvent),
	digest: z.boolean(),
	digestHour: z.number().int().min(0).max(23),
	timeZone: z.string().min(1).max(64)
});
export type EmailSettingsInput = z.infer<typeof EmailSettingsInput>;

export const DevMailMessage = z.object({
	id: z.string(),
	to: z.string(),
	kind: z.string(),
	subject: z.string(),
	text: z.string().nullable(),
	html: z.string().nullable(),
	createdAt: z.string()
});
export type DevMailMessage = z.infer<typeof DevMailMessage>;

/** What an unsubscribe link turns off. */
export const UnsubscribeScope = z.union([z.literal('all'), z.literal('digest'), z.string().regex(/^sub:[A-Za-z0-9_-]{1,64}$/)]);

/** Filter email subscriptions (saved filter, daily or weekly, at an hour in the subscriber's time zone). */
export const FilterSubscription = z.object({
	id: z.string(),
	filterId: z.string(),
	filterName: z.string(),
	frequency: z.enum(['daily', 'weekly']),
	hour: z.number().int().min(0).max(23),
	/** Weekly only: 0 Sunday to 6 Saturday. */
	weekday: z.number().int().min(0).max(6).nullable(),
	timeZone: z.string(),
	lastSentAt: z.string().nullable()
});
export type FilterSubscription = z.infer<typeof FilterSubscription>;

export const FilterSubscriptionInput = z.object({
	filterId: z.string().min(1).max(64),
	frequency: z.enum(['daily', 'weekly']),
	hour: z.number().int().min(0).max(23),
	weekday: z.number().int().min(0).max(6).nullable().optional(),
	timeZone: z.string().min(1).max(64)
});

const Ok = z.object({ ok: z.literal(true) });
const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };

/** Routes, spread into the shared contract (api.ts). */
export const emailRouteShapes = {
	'GET /me/email': r({ response: EmailSettings }),
	'PUT /me/email': r({ body: EmailSettingsInput, response: EmailSettings }),
	'POST /me/email/confirm-again': r({ response: Ok }),
	// Public: the token is the authority (sent only to the address being confirmed).
	'POST /email/confirm': r({ body: z.object({ token: z.string().min(10).max(1000) }), response: z.object({ ok: z.literal(true), address: z.string() }) }),
	// Public, no CSRF header: mail clients send RFC 8058 one-click unsubscribes as a form POST with the token in the URL.
	'POST /email/unsubscribe': r({ query: z.object({ token: z.string().max(1000).optional() }), body: z.unknown(), response: z.object({ ok: z.literal(true), scope: z.string() }) }),
	'GET /dev/mail': r({ response: z.object({ messages: z.array(DevMailMessage) }) }),
	'DELETE /dev/mail': r({ response: z.null() }),
	'GET /me/filter-subscriptions': r({ response: z.object({ subscriptions: z.array(FilterSubscription) }) }),
	'POST /me/filter-subscriptions': r({ body: FilterSubscriptionInput, response: FilterSubscription }),
	'DELETE /me/filter-subscriptions/:id': r({ params: z.object({ id: z.string() }), response: z.null() })
} as const;
