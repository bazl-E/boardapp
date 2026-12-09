/** A query problem with the character range it refers to (`start` inclusive, `end` exclusive). */
export class QueryError extends Error {
	readonly start: number;
	readonly end: number;
	constructor(message: string, start: number, end: number) {
		super(message);
		this.name = 'QueryError';
		this.start = start;
		this.end = Math.max(end, start);
	}
}

export function isQueryError(e: unknown): e is QueryError {
	return e instanceof QueryError;
}

/**
 * Two lines for a monospace display: the query, then carets under the bad part with the message.
 * Long queries are cut around the error so the carets stay visible.
 */
export function formatQueryError(query: string, err: { message: string; start: number; end: number }, width = 80): string {
	const flat = query.replace(/[\r\n\t]/g, ' ');
	const start = Math.min(Math.max(0, err.start), flat.length);
	const end = Math.min(Math.max(start + 1, err.end), flat.length + 1);
	let from = 0;
	if (flat.length > width && start > width / 2) from = Math.min(start - Math.floor(width / 2), Math.max(0, flat.length - width));
	const prefix = from > 0 ? '...' : '';
	const shown = prefix + flat.slice(from, from + width);
	const caretStart = start - from + prefix.length;
	const carets = '^'.repeat(Math.max(1, end - start));
	return `${shown}\n${' '.repeat(caretStart)}${carets} ${err.message}`;
}
