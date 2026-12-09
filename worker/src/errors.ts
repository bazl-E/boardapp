import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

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

export function errorJson(c: Context, status: ContentfulStatusCode, code: string, message: string, extra: { retryAfter?: number; details?: unknown } = {}) {
	if (extra.retryAfter !== undefined) c.header('retry-after', String(Math.ceil(extra.retryAfter)));
	return c.json({ error: { code, message, ...extra } }, status);
}

export const unauthorized = (msg = 'Sign in required') => new HttpError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found') => new HttpError(404, 'not_found', msg);
export const conflict = (msg: string, details?: unknown) => new HttpError(409, 'conflict', msg, undefined, details);
export const invalid = (msg: string, details?: unknown) => new HttpError(400, 'invalid', msg, undefined, details);
