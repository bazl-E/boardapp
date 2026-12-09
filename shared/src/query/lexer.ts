import { QueryError } from './errors';

export type TokenKind = 'word' | 'string' | 'number' | 'date' | 'rel' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof';

export interface Token {
	kind: TokenKind;
	/** Source text of the token. */
	text: string;
	/** Unquoted value for strings, otherwise the text. */
	value: string;
	start: number;
	end: number;
	/** Only in tolerant mode: a string without its closing quote. */
	unterminated?: boolean;
}

const OPS = ['!=', '!~', '>=', '<=', '=', '~', '>', '<'];
const WORD_START = /[\p{L}_@*]/u;
const WORD_REST = /[\p{L}\p{N}_@.\-:/*]/u;
const NUMLIKE_REST = /[\p{L}\p{N}_.\-:/]/u;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
export const REL_DATE = /^[-+]?\d+[mhdw]$/i;
const NUMBER = /^[-+]?\d+(\.\d+)?$/;

/**
 * Split a query into tokens. Throws QueryError for an unterminated string or an unexpected character,
 * unless `tolerant` is set (used by autocomplete on half-typed input).
 */
export function lex(src: string, tolerant = false): Token[] {
	const out: Token[] = [];
	let i = 0;
	while (i < src.length) {
		const ch = src[i]!;
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		const start = i;
		if (ch === '(' || ch === ')' || ch === ',') {
			out.push({ kind: ch === '(' ? 'lparen' : ch === ')' ? 'rparen' : 'comma', text: ch, value: ch, start, end: i + 1 });
			i++;
			continue;
		}
		if (ch === '"' || ch === "'") {
			let value = '';
			i++;
			let closed = false;
			while (i < src.length) {
				const c = src[i]!;
				if (c === '\\' && i + 1 < src.length) {
					value += src[i + 1];
					i += 2;
					continue;
				}
				if (c === ch) {
					closed = true;
					i++;
					break;
				}
				value += c;
				i++;
			}
			if (!closed) {
				if (!tolerant) throw new QueryError(`Unterminated string: add a closing ${ch}`, start, src.length);
				out.push({ kind: 'string', text: src.slice(start), value, start, end: src.length, unterminated: true });
				break;
			}
			out.push({ kind: 'string', text: src.slice(start, i), value, start, end: i });
			continue;
		}
		const op = OPS.find((o) => src.startsWith(o, i));
		const signedDigit = (ch === '-' || ch === '+') && /\d/.test(src[i + 1] ?? '');
		if (op && !signedDigit) {
			out.push({ kind: 'op', text: op, value: op, start, end: i + op.length });
			i += op.length;
			continue;
		}
		if (/\d/.test(ch) || signedDigit) {
			i++;
			while (i < src.length && NUMLIKE_REST.test(src[i]!)) i++;
			const text = src.slice(start, i);
			const kind: TokenKind = ISO_DATE.test(text) ? 'date' : REL_DATE.test(text) ? 'rel' : NUMBER.test(text) ? 'number' : 'word';
			out.push({ kind, text, value: text, start, end: i });
			continue;
		}
		if (WORD_START.test(ch)) {
			i++;
			while (i < src.length && WORD_REST.test(src[i]!)) i++;
			const text = src.slice(start, i);
			out.push({ kind: 'word', text, value: text, start, end: i });
			continue;
		}
		if (tolerant) {
			i++;
			continue;
		}
		throw new QueryError(`Unexpected character '${ch}'`, start, start + 1);
	}
	out.push({ kind: 'eof', text: '', value: '', start: src.length, end: src.length });
	return out;
}
