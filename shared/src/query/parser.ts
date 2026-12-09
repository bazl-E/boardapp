import { QueryError } from './errors';
import { FIELDS, KEYWORDS, findField, findFunction, opsFor, type CmpOp, type FieldDef, type QueryFieldName } from './fields';
import { lex, type Token } from './lexer';

export interface Span {
	start: number;
	end: number;
}

export interface FieldRef extends Span {
	name: QueryFieldName;
	raw: string;
}

export type ValueNode =
	| (Span & { kind: 'value'; text: string; token: Token['kind'] })
	| (Span & { kind: 'func'; name: string; args: ValueNode[] });

export type Expr =
	| (Span & { type: 'and'; left: Expr; right: Expr })
	| (Span & { type: 'or'; left: Expr; right: Expr })
	| (Span & { type: 'not'; expr: Expr })
	| (Span & { type: 'cmp'; field: FieldRef; op: CmpOp; value: ValueNode })
	| (Span & { type: 'in'; field: FieldRef; negated: boolean; values: ValueNode[] })
	| (Span & { type: 'empty'; field: FieldRef; negated: boolean })
	| (Span & { type: 'history'; field: FieldRef; op: 'was' | 'changed'; negated: boolean; values: ValueNode[]; mods?: { kw: string; value: ValueNode }[] });

export interface OrderTerm {
	field: FieldRef;
	dir: 'asc' | 'desc';
}

export interface QueryAst {
	where: Expr | null;
	orderBy: OrderTerm[];
}

const FIELD_HINT = FIELDS.filter((f) => f.kind !== 'order')
	.slice(0, 8)
	.map((f) => f.name)
	.join(', ');

class Parser {
	private i = 0;
	constructor(
		private readonly src: string,
		private readonly toks: Token[]
	) {}

	private peek(n = 0): Token {
		return this.toks[Math.min(this.i + n, this.toks.length - 1)]!;
	}
	private next(): Token {
		const t = this.peek();
		if (t.kind !== 'eof') this.i++;
		return t;
	}
	private isKw(t: Token, kw: string): boolean {
		return t.kind === 'word' && t.text.toLowerCase() === kw;
	}
	private describe(t: Token): string {
		return t.kind === 'eof' ? 'the end of the query' : `'${t.text}'`;
	}
	private fail(message: string, t: Token): never {
		throw new QueryError(message, t.start, t.kind === 'eof' ? t.start + 1 : t.end);
	}

	parse(): QueryAst {
		let where: Expr | null = null;
		if (this.peek().kind !== 'eof' && !this.isKw(this.peek(), 'order')) where = this.or();
		const orderBy: OrderTerm[] = [];
		if (this.isKw(this.peek(), 'order')) {
			this.next();
			if (!this.isKw(this.peek(), 'by')) this.fail(`Expected BY after ORDER, found ${this.describe(this.peek())}`, this.peek());
			this.next();
			for (;;) {
				const ft = this.peek();
				const field = this.fieldRef();
				const def = findField(field.raw)!;
				if (!def.orderable) this.fail(`Results cannot be sorted by ${def.name}`, ft);
				let dir: 'asc' | 'desc' = 'asc';
				if (this.isKw(this.peek(), 'asc') || this.isKw(this.peek(), 'desc')) dir = this.next().text.toLowerCase() as 'asc' | 'desc';
				orderBy.push({ field, dir });
				if (this.peek().kind === 'comma') {
					this.next();
					continue;
				}
				break;
			}
		}
		const t = this.peek();
		if (t.kind !== 'eof') {
			if (t.kind === 'rparen') this.fail(`Unexpected ')': there is no matching '('`, t);
			this.fail(`Unexpected ${this.describe(t)}: expected AND, OR or ORDER BY`, t);
		}
		return { where, orderBy };
	}

	private or(): Expr {
		let left = this.and();
		while (this.isKw(this.peek(), 'or')) {
			this.next();
			const right = this.and();
			left = { type: 'or', left, right, start: left.start, end: right.end };
		}
		return left;
	}

	private and(): Expr {
		let left = this.not();
		while (this.isKw(this.peek(), 'and')) {
			this.next();
			const right = this.not();
			left = { type: 'and', left, right, start: left.start, end: right.end };
		}
		return left;
	}

	private not(): Expr {
		const t = this.peek();
		if (this.isKw(t, 'not')) {
			this.next();
			const expr = this.not();
			return { type: 'not', expr, start: t.start, end: expr.end };
		}
		return this.primary();
	}

	private primary(): Expr {
		const t = this.peek();
		if (t.kind === 'lparen') {
			this.next();
			const e = this.or();
			const close = this.peek();
			if (close.kind !== 'rparen') this.fail(`Missing closing parenthesis for the '(' at position ${t.start + 1}`, close);
			this.next();
			return { ...e, start: t.start, end: close.end };
		}
		return this.clause();
	}

	private fieldRef(): FieldRef {
		const t = this.peek();
		if (t.kind === 'eof') this.fail(`Expected a field, such as ${FIELD_HINT}`, t);
		if ((t.kind !== 'word' && t.kind !== 'string') || (t.kind === 'word' && KEYWORDS.has(t.text.toLowerCase())))
			this.fail(`Expected a field, found ${this.describe(t)}`, t);
		const def = findField(t.value);
		if (!def) this.fail(`Unknown field '${t.value}'. Fields include ${FIELD_HINT}`, t);
		this.next();
		return { name: def.name, raw: t.value, start: t.start, end: t.end };
	}

	private checkOp(def: FieldDef, op: string, t: Token): void {
		if (def.kind === 'order') this.fail(`${def.name} can only be used in ORDER BY`, t);
		const ok = opsFor(def.kind);
		if (!ok.includes(op)) this.fail(`'${op}' cannot be used with ${def.name}. Use ${ok.join(', ')}`, t);
	}

	private clause(): Expr {
		const field = this.fieldRef();
		const def = findField(field.raw)!;
		const t = this.peek();
		if (t.kind === 'op') {
			this.next();
			const op = t.text as CmpOp;
			// `= EMPTY` and `!= EMPTY` read as IS [NOT] EMPTY.
			const v = this.peek();
			if ((op === '=' || op === '!=') && (this.isKw(v, 'empty') || this.isKw(v, 'null'))) {
				this.checkOp(def, 'IS', t);
				this.next();
				return { type: 'empty', field, negated: op === '!=', start: field.start, end: v.end };
			}
			this.checkOp(def, op, t);
			const value = this.value(t.text);
			return { type: 'cmp', field, op, value, start: field.start, end: value.end };
		}
		if (this.isKw(t, 'is')) {
			this.next();
			this.checkOp(def, 'IS', t);
			let negated = false;
			if (this.isKw(this.peek(), 'not')) {
				this.next();
				negated = true;
			}
			const e = this.peek();
			if (!this.isKw(e, 'empty') && !this.isKw(e, 'null')) this.fail(`Expected EMPTY after IS${negated ? ' NOT' : ''}`, e);
			this.next();
			return { type: 'empty', field, negated, start: field.start, end: e.end };
		}
		if (this.isKw(t, 'in') || (this.isKw(t, 'not') && this.isKw(this.peek(1), 'in'))) {
			const negated = this.isKw(t, 'not');
			if (negated) this.next();
			const inTok = this.next();
			this.checkOp(def, negated ? 'NOT IN' : 'IN', t);
			const { values, end } = this.list(inTok);
			return { type: 'in', field, negated, values, start: field.start, end };
		}
		if (this.isKw(t, 'was') || this.isKw(t, 'changed')) {
			const op = t.text.toLowerCase() as 'was' | 'changed';
			if (!def.history)
				this.fail(`${op.toUpperCase()} works only on status, assignee and labels (GitHub keeps history only for those)`, t);
			this.next();
			if (op === 'changed') {
				let end = t.end;
				const values: ValueNode[] = [];
				const mods: { kw: string; value: ValueNode }[] = [];
				while (['from', 'to', 'by', 'after', 'before', 'on', 'during'].some((k) => this.isKw(this.peek(), k))) {
					const kw = this.next().text.toLowerCase();
					const v = this.value(t.text);
					values.push(v);
					mods.push({ kw, value: v });
					end = v.end;
				}
				return { type: 'history', field, op, negated: false, values, mods, start: field.start, end };
			}
			let negated = false;
			if (this.isKw(this.peek(), 'not')) {
				this.next();
				negated = true;
			}
			if (this.isKw(this.peek(), 'in')) {
				const inTok = this.next();
				const { values, end } = this.list(inTok);
				return { type: 'history', field, op, negated, values, start: field.start, end };
			}
			const v = this.value('WAS');
			return { type: 'history', field, op, negated, values: [v], start: field.start, end: v.end };
		}
		const ops = opsFor(def.kind);
		this.fail(`Expected an operator after ${def.name} (${ops.join(', ')}), found ${this.describe(t)}`, t);
	}

	private list(inTok: Token): { values: ValueNode[]; end: number } {
		const open = this.peek();
		// `sprint IN openSprints()`
		if (open.kind === 'word' && this.peek(1).kind === 'lparen' && !KEYWORDS.has(open.text.toLowerCase())) {
			const v = this.value('IN');
			return { values: [v], end: v.end };
		}
		if (open.kind !== 'lparen') this.fail(`Expected '(' after ${inTok.text.toUpperCase()}, for example status IN ("To Do", Done)`, open);
		this.next();
		const values: ValueNode[] = [];
		for (;;) {
			values.push(this.value(values.length ? ',' : '('));
			const t = this.peek();
			if (t.kind === 'comma') {
				this.next();
				continue;
			}
			if (t.kind === 'rparen') {
				this.next();
				return { values, end: t.end };
			}
			this.fail(`Missing closing parenthesis for the list at position ${open.start + 1}`, t);
		}
	}

	private value(after: string): ValueNode {
		const t = this.peek();
		const missing = () => this.fail(`Missing value after '${after}'`, t);
		if (t.kind === 'eof' || t.kind === 'rparen' || t.kind === 'comma' || t.kind === 'op' || t.kind === 'lparen') missing();
		if (t.kind === 'word' && KEYWORDS.has(t.text.toLowerCase())) missing();
		this.next();
		if (t.kind === 'word' && this.peek().kind === 'lparen') {
			const fn = findFunction(t.text);
			if (!fn) this.fail(`Unknown function '${t.text}()'`, t);
			const open = this.next();
			const args: ValueNode[] = [];
			if (this.peek().kind !== 'rparen') {
				for (;;) {
					args.push(this.value(args.length ? ',' : '('));
					if (this.peek().kind === 'comma') {
						this.next();
						continue;
					}
					break;
				}
			}
			const close = this.peek();
			if (close.kind !== 'rparen') this.fail(`Missing closing parenthesis for ${fn.name}( at position ${open.start + 1}`, close);
			this.next();
			if (args.length > fn.args) this.fail(`${fn.name}() takes ${fn.args === 0 ? 'no arguments' : `at most ${fn.args} argument${fn.args === 1 ? '' : 's'}`}`, t);
			return { kind: 'func', name: fn.name, args, start: t.start, end: close.end };
		}
		return { kind: 'value', text: t.value, token: t.kind, start: t.start, end: t.end };
	}
}

/** Parse a query into an AST. Throws QueryError. */
export function parse(src: string): QueryAst {
	return new Parser(src, lex(src)).parse();
}

/** Walk every comparison-like node of an expression. */
export function walk(e: Expr | null, fn: (e: Expr) => void): void {
	if (!e) return;
	fn(e);
	if (e.type === 'and' || e.type === 'or') {
		walk(e.left, fn);
		walk(e.right, fn);
	} else if (e.type === 'not') walk(e.expr, fn);
}
