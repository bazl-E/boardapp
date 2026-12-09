import type { Item } from '../domain';
import { QueryError } from './errors';
import { compileAst, type CompiledQuery, type QueryContext } from './evaluate';
import { parse, type QueryAst } from './parser';

export * from './errors';
export * from './fields';
export { lex, type Token, type TokenKind } from './lexer';
export { parse, walk, type QueryAst, type Expr, type ValueNode, type FieldRef, type OrderTerm } from './parser';
export { compileAst, queryNeeds, resolveDate, type QueryContext, type CompiledQuery, type DateValue, type HistoryEvent } from './evaluate';
export { complete, type Suggestion, type SuggestionKind, type CompletionContext } from './complete';
export { toGitHubSearch, type GitHubSearch, type GitHubSearchOptions } from './github';

export type ParseResult = { ok: true; ast: QueryAst } | { ok: false; error: QueryError };
export type CompileResult = ({ ok: true } & CompiledQuery) | { ok: false; error: QueryError };

function asQueryError(e: unknown, q: string): QueryError {
	if (e instanceof QueryError) return e;
	return new QueryError(e instanceof Error ? e.message : String(e), 0, q.length);
}

/** Parse without throwing. */
export function parseQuery(q: string): ParseResult {
	try {
		return { ok: true, ast: parse(q) };
	} catch (e) {
		return { ok: false, error: asQueryError(e, q) };
	}
}

/** Parse and compile against a context (values are checked against the space). Never throws. */
export function compileQuery(q: string, ctx: QueryContext = {}): CompileResult {
	try {
		return { ok: true, ...compileAst(parse(q), ctx) };
	} catch (e) {
		return { ok: false, error: asQueryError(e, q) };
	}
}

/** Filter and sort items with a query. Throws QueryError on a bad query. */
export function runQuery(items: Item[], q: string, ctx: QueryContext = {}): Item[] {
	const c = compileAst(parse(q), ctx);
	const out = items.filter(c.filter);
	return c.compare ? out.sort(c.compare) : out;
}
