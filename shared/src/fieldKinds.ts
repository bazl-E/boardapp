/**
 * Custom field kinds of our own (paragraph, checkbox, URL, people, labels, formula, dependent dropdown, time stamp).
 * GitHub Projects only have TEXT, NUMBER, DATE, SINGLE_SELECT and ITERATION fields, so each kind is stored in a
 * TEXT field (a formula in a NUMBER field the app never writes), with the kind and its settings in the space config
 * (`fieldKinds`, keyed by field id). The Worker and the mock check every value with `parseKindValue`; the app
 * computes formulas with `evalFormula`. Pure logic, unit tested.
 */
import type { CustomField, CustomKind, CustomKindHint } from './domain';

export const KIND_LABELS: Record<CustomKind, string> = {
	paragraph: 'Paragraph',
	checkbox: 'Checkbox',
	url: 'URL',
	people: 'People',
	labels: 'Labels',
	formula: 'Formula',
	cascade: 'Dependent dropdown',
	timestamp: 'Time stamp'
};

/** The GitHub field type a kind is stored in. */
export const kindStorage = (k: CustomKind): 'TEXT' | 'NUMBER' => (k === 'formula' ? 'NUMBER' : 'TEXT');

/** GitHub text field values are kept short; this stays under the limit we measured for Project text values. */
export const MAX_TEXT_VALUE = 1000;
export const MAX_LIST = 20;
/** Separator between a dependent dropdown's parent and child option in the stored text. */
export const CASCADE_SEP = ' > ';

export class KindValueError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'KindValueError';
	}
}

const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** A stored comma list ("a, b") as its parts, trimmed, without blanks and duplicates (case-insensitive). */
export function splitList(raw: string | number | null | undefined): string[] {
	if (raw === null || raw === undefined) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const p of String(raw).split(',')) {
		const v = p.trim();
		if (v && !seen.has(v.toLowerCase())) {
			seen.add(v.toLowerCase());
			out.push(v);
		}
	}
	return out;
}
export const joinList = (xs: string[]): string => xs.join(', ');

/** A stored dependent dropdown value as its parent and child options. */
export function splitCascade(raw: string | number | null | undefined): { parent: string; child: string | null } | null {
	if (raw === null || raw === undefined || String(raw).trim() === '') return null;
	const [parent, ...rest] = String(raw).split(CASCADE_SEP);
	const child = rest.join(CASCADE_SEP).trim();
	return { parent: parent!.trim(), child: child || null };
}
export const joinCascade = (parent: string, child: string | null | undefined): string => (child ? `${parent}${CASCADE_SEP}${child}` : parent);

/** A field with its kind settings, as the API returns it. */
export type KindField = Pick<CustomField, 'name' | 'kind' | 'tree' | 'choices'>;

/**
 * Checks and normalizes a value for a field of our own kind. Returns the text to store, or null to clear.
 * Throws KindValueError with a message for people when the value does not fit.
 */
export function parseKindValue(f: KindField, value: string | number | boolean | null): string | null {
	if (!f.kind) throw new KindValueError(`${f.name} is not a field of our own kind`);
	if (f.kind === 'formula') throw new KindValueError(`${f.name} is a formula: it is computed and cannot be set`);
	if (value === null || value === '' || value === false) return null;
	const text = String(value).trim();
	if (!text) return null;
	switch (f.kind) {
		case 'paragraph':
			if (text.length > MAX_TEXT_VALUE) throw new KindValueError(`${f.name} can hold at most ${MAX_TEXT_VALUE} characters`);
			return text;
		case 'checkbox':
			if (value === true || /^(true|yes|1|on)$/i.test(text)) return 'true';
			if (/^(false|no|0|off)$/i.test(text)) return null;
			throw new KindValueError(`${f.name} is a checkbox: send true or false`);
		case 'url': {
			let u: URL;
			try {
				u = new URL(text);
			} catch {
				throw new KindValueError(`${f.name} needs a full web address (https://...)`);
			}
			if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new KindValueError(`${f.name} needs an http or https address`);
			if (text.length > MAX_TEXT_VALUE) throw new KindValueError(`${f.name} is too long`);
			return u.toString();
		}
		case 'people': {
			const logins = splitList(text).map((l) => l.replace(/^@/, ''));
			if (logins.length > MAX_LIST) throw new KindValueError(`${f.name} can name at most ${MAX_LIST} people`);
			const bad = logins.find((l) => !LOGIN_RE.test(l));
			if (bad) throw new KindValueError(`"${bad}" is not a GitHub login`);
			return logins.length ? joinList(logins) : null;
		}
		case 'labels': {
			const labels = splitList(text);
			if (labels.length > MAX_LIST) throw new KindValueError(`${f.name} can hold at most ${MAX_LIST} labels`);
			const long = labels.find((l) => l.length > 50);
			if (long) throw new KindValueError(`A label can be at most 50 characters`);
			if (f.choices?.length) {
				const byLower = new Map(f.choices.map((c) => [c.toLowerCase(), c]));
				const unknown = labels.find((l) => !byLower.has(l.toLowerCase()));
				if (unknown) throw new KindValueError(`${f.name} has no label "${unknown}"`);
				return labels.length ? joinList(labels.map((l) => byLower.get(l.toLowerCase())!)) : null;
			}
			return labels.length ? joinList(labels) : null;
		}
		case 'cascade': {
			const v = splitCascade(text)!;
			const tree = f.tree ?? {};
			const parent = Object.keys(tree).find((p) => p.toLowerCase() === v.parent.toLowerCase());
			if (!parent) throw new KindValueError(`${f.name} has no option "${v.parent}"`);
			if (!v.child) return parent;
			const child = tree[parent]!.find((c) => c.toLowerCase() === v.child!.toLowerCase());
			if (!child) throw new KindValueError(`"${v.child}" is not an option under "${parent}"`);
			return joinCascade(parent, child);
		}
		case 'timestamp': {
			const t = Date.parse(text);
			if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) || Number.isNaN(t)) throw new KindValueError(`${f.name} needs a date and time (YYYY-MM-DDTHH:MM)`);
			return new Date(t).toISOString();
		}
	}
}

/* ---------- formulas ---------- */

/**
 * Formula syntax: numbers, `+ - * /`, parentheses and field references in braces, e.g. `{Story points} * 2 + {Effort}`.
 * References name a NUMBER custom field or "Story points". No functions and no other names, so nothing is evaluated
 * as code.
 */
export type Formula = { t: 'num'; v: number } | { t: 'ref'; name: string } | { t: 'neg'; e: Formula } | { t: 'op'; op: '+' | '-' | '*' | '/'; a: Formula; b: Formula };

export class FormulaError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'FormulaError';
	}
}

export function parseFormula(src: string): Formula {
	let i = 0;
	const ws = () => {
		while (i < src.length && /\s/.test(src[i]!)) i++;
	};
	const expr = (): Formula => {
		let a = term();
		for (;;) {
			ws();
			const c = src[i];
			if (c !== '+' && c !== '-') return a;
			i++;
			a = { t: 'op', op: c, a, b: term() };
		}
	};
	const term = (): Formula => {
		let a = unary();
		for (;;) {
			ws();
			const c = src[i];
			if (c !== '*' && c !== '/') return a;
			i++;
			a = { t: 'op', op: c, a, b: unary() };
		}
	};
	const unary = (): Formula => {
		ws();
		if (src[i] === '-') {
			i++;
			return { t: 'neg', e: unary() };
		}
		return atom();
	};
	const atom = (): Formula => {
		ws();
		const c = src[i];
		if (c === '(') {
			i++;
			const e = expr();
			ws();
			if (src[i] !== ')') throw new FormulaError('A bracket is not closed');
			i++;
			return e;
		}
		if (c === '{') {
			const end = src.indexOf('}', i);
			if (end < 0) throw new FormulaError('A field name is missing its closing brace');
			const name = src.slice(i + 1, end).trim();
			if (!name) throw new FormulaError('Empty field name in braces');
			i = end + 1;
			return { t: 'ref', name };
		}
		const m = /^\d+(\.\d+)?/.exec(src.slice(i));
		if (m) {
			i += m[0].length;
			return { t: 'num', v: Number(m[0]) };
		}
		throw new FormulaError(c === undefined ? 'The formula ends too early' : `Unexpected "${c}" in the formula`);
	};
	if (!src.trim()) throw new FormulaError('The formula is empty');
	const out = expr();
	ws();
	if (i < src.length) throw new FormulaError(`Unexpected "${src[i]}" in the formula`);
	return out;
}

/** Field names a formula reads. */
export function formulaRefs(f: Formula): string[] {
	if (f.t === 'ref') return [f.name];
	if (f.t === 'neg') return formulaRefs(f.e);
	if (f.t === 'op') return [...new Set([...formulaRefs(f.a), ...formulaRefs(f.b)])];
	return [];
}

/** The value, or null when a field it reads is empty or it divides by zero. Names match case-insensitively. */
export function evalFormula(f: Formula, values: (name: string) => number | null | undefined): number | null {
	const go = (e: Formula): number | null => {
		if (e.t === 'num') return e.v;
		if (e.t === 'ref') {
			const v = values(e.name);
			return typeof v === 'number' && Number.isFinite(v) ? v : null;
		}
		if (e.t === 'neg') {
			const v = go(e.e);
			return v === null ? null : -v;
		}
		const a = go(e.a);
		const b = go(e.b);
		if (a === null || b === null) return null;
		if (e.op === '+') return a + b;
		if (e.op === '-') return a - b;
		if (e.op === '*') return a * b;
		return b === 0 ? null : a / b;
	};
	const v = go(f);
	return v === null ? null : Math.round(v * 1e6) / 1e6;
}

/** Built-in numeric fields a formula may read besides NUMBER custom fields. */
export const FORMULA_BUILTINS = ['Story points'];

/**
 * Checks a formula against the fields it may read (names of NUMBER fields that are not formulas, plus "Story
 * points"). Returns the formula with names spelled as the fields are. Throws FormulaError.
 */
export function checkFormula(src: string, numericNames: string[], self?: string): string {
	const tree = parseFormula(src);
	const known = new Map([...numericNames, ...FORMULA_BUILTINS].map((n) => [n.toLowerCase(), n]));
	for (const r of formulaRefs(tree)) {
		if (self && r.toLowerCase() === self.toLowerCase()) throw new FormulaError('A formula cannot read its own field');
		if (!known.has(r.toLowerCase())) throw new FormulaError(`No number field named "${r}"`);
	}
	return src.trim().replace(/\{([^}]*)\}/g, (_, n: string) => `{${known.get(n.trim().toLowerCase()) ?? n.trim()}}`);
}

/** Item values a formula reads: NUMBER custom fields by name and the story points. */
export function formulaInputs(fields: Pick<CustomField, 'id' | 'name' | 'dataType' | 'kind'>[], item: { points: number | null; custom?: Record<string, string | number> }) {
	const byName = new Map<string, number | null>();
	byName.set('story points', item.points);
	for (const f of fields) {
		if (f.dataType !== 'NUMBER' || f.kind === 'formula') continue;
		const v = item.custom?.[f.id];
		byName.set(f.name.toLowerCase(), typeof v === 'number' ? v : v === undefined || v === '' ? null : Number(v));
	}
	return (name: string) => byName.get(name.toLowerCase()) ?? null;
}

/** The config entry for a kind from the create or edit form (only the settings that kind uses). */
export function kindHint(kind: CustomKind, s: { formula?: string; tree?: Record<string, string[]>; choices?: string[] }): CustomKindHint {
	const h: CustomKindHint = { k: kind };
	if (kind === 'formula' && s.formula) h.f = s.formula;
	if (kind === 'cascade' && s.tree) h.o = s.tree;
	if (kind === 'labels' && s.choices?.length) h.l = s.choices;
	return h;
}

/** Checks a dependent dropdown tree: at least one parent option, no duplicate names. Throws KindValueError. */
export function checkTree(tree: Record<string, string[]> | undefined): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	const parents = new Set<string>();
	for (const [p, kids] of Object.entries(tree ?? {})) {
		const name = p.trim();
		if (!name) continue;
		if (name.includes(CASCADE_SEP.trim())) throw new KindValueError(`Option "${name}" cannot contain "${CASCADE_SEP.trim()}"`);
		if (parents.has(name.toLowerCase())) throw new KindValueError(`Option "${name}" is listed twice`);
		parents.add(name.toLowerCase());
		const seen = new Set<string>();
		out[name] = kids
			.map((k) => k.trim())
			.filter((k) => {
				if (!k || seen.has(k.toLowerCase())) return false;
				if (k.includes(CASCADE_SEP.trim())) throw new KindValueError(`Option "${k}" cannot contain "${CASCADE_SEP.trim()}"`);
				seen.add(k.toLowerCase());
				return true;
			});
	}
	if (!Object.keys(out).length) throw new KindValueError('A dependent dropdown needs at least one option');
	return out;
}

/** Merge the config's kind entry into a field as the API returns it. */
export function withKind<F extends CustomField>(f: F, hint: CustomKindHint | undefined): F {
	if (!hint) return f;
	return {
		...f,
		kind: hint.k,
		...(hint.f !== undefined ? { formula: hint.f } : {}),
		...(hint.o ? { tree: hint.o } : {}),
		...(hint.l ? { choices: hint.l } : {})
	};
}
