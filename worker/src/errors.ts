import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { redactText, redactValue } from './redact';

/** Every error response: `{ error: { code, message, retryAfter?, details? } }` (shared ApiError). */
export class HttpError extends Error {
	constructor(
		public status: ContentfulStatusCode,
		public code: string,
		message: string,
		public retryAfter?: number,
		public details?: unknown
	) {
		super(message);
		this.name = 'HttpError';
	}
}

/**
 * Every error body goes out through here, so the message and details are scrubbed of the request's GitHub token
 * and of anything token-shaped (defence in depth: GitHub's own error text is passed on by some routes).
 */
export function errorJson(c: Context, status: ContentfulStatusCode, code: string, message: string, extra: { retryAfter?: number; details?: unknown } = {}) {
	if (extra.retryAfter !== undefined) c.header('retry-after', String(Math.ceil(extra.retryAfter)));
	let token: string | undefined;
	try {
		token = (c.get('session') as { token?: string } | null | undefined)?.token;
	} catch {
		token = undefined;
	}
	const secrets = token ? [token] : [];
	const safe = { ...extra, ...(extra.details !== undefined ? { details: redactValue(extra.details, secrets, { strict: true }) } : {}) };
	return c.json({ error: { code, message: redactText(message, secrets, { strict: true }), ...safe } }, status);
}

export const unauthorized = (msg = 'Sign in required') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found') => new HttpError(404, 'not_found', msg);
export const conflict = (msg: string, details?: unknown) => new HttpError(409, 'conflict', msg, undefined, details);
export const invalid = (msg: string, details?: unknown) => new HttpError(400, 'invalid', msg, undefined, details);
