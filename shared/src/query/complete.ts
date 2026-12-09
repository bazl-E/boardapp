import { FIELDS, FUNCTIONS, KEYWORDS, LINK_TYPES, findField, functionFits, opsFor, type FieldDef } from './fields';
import { lex, type Token } from './lexer';

export type SuggestionKind = 'field' | 'operator' | 'value' | 'keyword' | 'function';

export interface Suggestion {
	kind: SuggestionKind;
	/** Shown in the list. */
	label: string;
	/** Text that replaces `from..to`. */
	insert: string;
	detail?: string;
	from: number;
	to: number;
}

/** Values to offer, usually built from the loaded space and items. */
export interface CompletionContext {
	statuses?: string[];
	priorities?: string[];
	sprints?: string[];
	types?: string[];
	labels?: string[];
	components?: string[];
	versions?: string[];
	people?: string[];
	epics?: { key: string; title: string }[];
	spaces?: string[];
}

type State =
	| 'field'
	| 'op'
	| 'opNot'
	| 'is'
	| 'isNot'
	| 'value'
	| 'listOpen'
	| 'listValue'
	| 'listAfter'
	| 'after'
	| 'orderBy'
	| 'orderField'
	| 'orderDir'
	| 'orderNext';

const quote = (s: string) => (/^[\p{L}_@][\p{L}\p{N}_@.\-:/]*$/u.test(s) && !KEYWORDS.has(s.toLowerCase()) ? s : `"${s.replace(/"/g, '\\"')}"`);

/** Walk the tokens before the cursor and work out what is expected next. */
function stateAfter(toks: Token[]): { state: State; field?: FieldDef } {
	let state: State = 'field';
	let field: FieldDef | undefined;
	let depth = 0; // function call nesting inside a value
	const kw = (t: Token, k: string) => t.kind === 'word' && t.text.toLowerCase() === k;
	for (let i = 0; i < toks.length; i++) {
		const t = toks[i]!;
		if (depth > 0) {
			if (t.kind === 'lparen') depth++;
			if (t.kind === 'rparen') depth--;
			continue;
		}
		const nextIsParen = toks[i + 1]?.kind === 'lparen';
		switch (state) {
			case 'field':
				if (kw(t, 'not') || t.kind === 'lparen') break;
				if (kw(t, 'order')) state = 'orderBy';
				else if (t.kind === 'word' || t.kind === 'string') {
					field = findField(t.value);
					state = 'op';
				}
				break;
			case 'op':
				if (t.kind === 'op') state = 'value';
				else if (kw(t, 'in')) state = 'listOpen';
				else if (kw(t, 'not')) state = 'opNot';
				else if (kw(t, 'is')) state = 'is';
				else if (kw(t, 'was')) state = 'value';
				else if (kw(t, 'changed')) state = 'after';
				break;
			case 'opNot':
				if (kw(t, 'in')) state = 'listOpen';
				break;
			case 'is':
				state = kw(t, 'not') ? 'isNot' : 'after';
				break;
			case 'isNot':
				state = 'after';
				break;
			case 'value':
				if (kw(t, 'empty') || kw(t, 'null')) state = 'after';
				else if (kw(t, 'in')) state = 'listOpen';
				else if (kw(t, 'not')) state = 'value';
				else {
					if (t.kind === 'word' && nextIsParen) {
						depth = 1;
						i++;
					}
					state = 'after';
				}
				break;
			case 'listOpen':
				if (t.kind === 'lparen') state = 'listValue';
				else if (t.kind === 'word' && nextIsParen) {
					depth = 1;
					i++;
					state = 'after';
				}
				break;
			case 'listValue':
				if (t.kind === 'rparen') state = 'after';
				else {
					if (t.kind === 'word' && nextIsParen) {
						depth = 1;
						i++;
					}
					state = 'listAfter';
				}
				break;
			case 'listAfter':
				if (t.kind === 'comma') state = 'listValue';
				else if (t.kind === 'rparen') state = 'after';
				break;
			case 'after':
				if (kw(t, 'and') || kw(t, 'or')) state = 'field';
				else if (kw(t, 'order')) state = 'orderBy';
				break;
			case 'orderBy':
				if (kw(t, 'by')) state = 'orderField';
				break;
			case 'orderField':
				state = 'orderDir';
				break;
			case 'orderDir':
				if (t.kind === 'comma') state = 'orderField';
				else state = 'orderNext';
				break;
			case 'orderNext':
				if (t.kind === 'comma') state = 'orderField';
				break;
		}
	}
	return { state, field };
}

function valuesFor(f: FieldDef | undefined, ctx: CompletionContext): { label: string; kind: SuggestionKind; detail?: string; insert?: string }[] {
	if (!f) return [];
	const v = (list: string[] | undefined) => (list ?? []).map((label) => ({ label, kind: 'value' as const }));
	const fns = FUNCTIONS.filter((fn) => functionFits(fn, f.name, f.kind)).map((fn) => ({
		label: `${fn.name}()`,
		insert: `${fn.name}()`,
		kind: 'function' as const,
		detail: fn.description
	}));
	switch (f.name) {
		case 'status':
			return v(ctx.statuses);
		case 'priority':
			return v(ctx.priorities);
		case 'sprint':
			return [...fns, ...v(ctx.sprints)];
		case 'type':
			return [...v(ctx.types), ...fns];
		case 'labels':
			return v(ctx.labels);
		case 'component':
			return [...v(ctx.components), ...fns];
		case 'fixVersion':
			return [...v(ctx.versions), ...fns];
		case 'key':
			return fns;
		case 'linkType':
			return v([...LINK_TYPES]);
		case 'hierarchyLevel':
			return [
				{ label: '1', kind: 'value', detail: 'Epics' },
				{ label: '0', kind: 'value', detail: 'Standard work' },
				{ label: '-1', kind: 'value', detail: 'Subtasks' }
			];
		case 'space':
			return v(ctx.spaces);
		case 'assignee':
		case 'reporter':
		case 'watcher':
			return [...fns.filter((x) => x.label === 'currentUser()'), ...v(ctx.people)];
		case 'parent':
			return (ctx.epics ?? []).map((e) => ({ label: e.key, kind: 'value' as const, detail: e.title }));
		case 'statusCategory':
			return v(['To Do', 'In Progress', 'Done']);
		case 'resolution':
			return v(['Done', "Won't do", 'Duplicate']);
		case 'flagged':
			return v(['true', 'false']);
		default:
			if (f.kind === 'date')
				return [
					...fns,
					{ label: '-7d', kind: 'value', detail: '7 days ago' },
					{ label: '-1w', kind: 'value', detail: '1 week ago' }
				];
			return [];
	}
}

/**
 * Suggestions for the cursor position in `query`. The word under the cursor (if any) is the filter and
 * the replace range; suggestions starting with it come first.
 */
export function complete(query: string, cursor: number, ctx: CompletionContext = {}, limit = 50): Suggestion[] {
	const before = query.slice(0, cursor);
	const toks = lex(before, true).filter((t) => t.kind !== 'eof');
	let partial = '';
	let from = cursor;
	const last = toks.at(-1);
	if (last && last.end === cursor && (last.kind === 'word' || last.unterminated || last.kind === 'number' || last.kind === 'rel' || last.kind === 'date')) {
		toks.pop();
		partial = last.kind === 'string' ? last.value : last.text;
		from = last.start;
	} else if (last && last.end === cursor && last.kind === 'op' && toks.length) {
		// `status !` or `due >`: the operator itself is being typed.
		const prev = stateAfter(toks.slice(0, -1));
		if (prev.state === 'op') {
			toks.pop();
			partial = last.text;
			from = last.start;
		}
	}
	// Replace the rest of a word the cursor sits inside.
	let to = cursor;
	while (to < query.length && /[\p{L}\p{N}_@.\-:/*]/u.test(query[to]!)) to++;

	const { state, field } = stateAfter(toks);
	let items: { label: string; kind: SuggestionKind; detail?: string; insert?: string }[] = [];
	const kws = (list: string[]) => list.map((label) => ({ label, kind: 'keyword' as const }));
	switch (state) {
		case 'field':
		case 'orderField':
			items = FIELDS.filter((f) => (state === 'field' ? f.kind !== 'order' : f.orderable)).map((f) => ({
				label: f.name,
				kind: 'field' as const,
				detail: f.description
			}));
			if (state === 'field' && toks.length) items.push(...kws(['NOT']));
			break;
		case 'op':
			items = opsFor(field?.kind ?? 'eq').map((o) => ({ label: o === 'IS' ? 'IS EMPTY' : o, kind: 'operator' as const }));
			if (field?.kind !== 'text' && field?.kind !== 'bool' && field?.kind !== 'order') items.push({ label: 'IS NOT EMPTY', kind: 'operator' });
			if (field?.history) items.push({ label: 'WAS', kind: 'operator' }, { label: 'CHANGED', kind: 'operator' });
			break;
		case 'opNot':
			items = kws(['IN']);
			break;
		case 'is':
			items = kws(['EMPTY', 'NOT EMPTY']);
			break;
		case 'isNot':
			items = kws(['EMPTY']);
			break;
		case 'value':
		case 'listValue':
			items = valuesFor(field, ctx);
			break;
		case 'listOpen':
			items = [{ label: '(', kind: 'keyword' }];
			break;
		case 'listAfter':
			items = [
				{ label: ',', kind: 'keyword' },
				{ label: ')', kind: 'keyword' }
			];
			break;
		case 'after':
			items = kws(['AND', 'OR', 'ORDER BY']);
			break;
		case 'orderBy':
			items = kws(['BY']);
			break;
		case 'orderDir':
			items = kws(['ASC', 'DESC', ',']);
			break;
		case 'orderNext':
			items = kws([',']);
			break;
	}
	const p = partial.toLowerCase();
	const scored = items
		.map((s) => {
			const l = s.label.toLowerCase();
			const score = !p ? 1 : l.startsWith(p) ? 0 : l.includes(p) ? 1 : -1;
			return { s, score };
		})
		.filter((x) => x.score >= 0)
		.sort((a, b) => a.score - b.score);
	return scored.slice(0, limit).map(({ s }) => ({
		kind: s.kind,
		label: s.label,
		insert: s.insert ?? (s.kind === 'value' ? quote(s.label) : s.label),
		detail: s.detail,
		from,
		to
	}));
}
