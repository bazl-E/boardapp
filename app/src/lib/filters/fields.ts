import type { Item, SpaceDetail } from '@boardapp/shared';
import { valueless, type RuleOp } from '@boardapp/shared';
import type { UrlFilter } from '#lib/filterUrl.js';

/**
 * Fields of the Filter popover's Basic tab. Space is always pinned at the top; the rest are chosen,
 * ordered and pinned per browser (localStorage), like a personal filter layout.
 */
export type FieldId =
	| 'parent'
	| 'assignee'
	| 'status'
	| 'type'
	| 'labels'
	| 'reporter'
	| 'priority'
	| 'sprint'
	| 'version'
	| 'component'
	| 'created'
	| 'updated'
	| 'due'
	| 'resolution'
	| 'points'
	| 'flagged'
	| 'watching';

export const FIELD_LABEL: Record<FieldId, string> = {
	parent: 'Parent',
	assignee: 'Assignee',
	status: 'Status',
	type: 'Work type',
	labels: 'Labels',
	reporter: 'Reporter',
	priority: 'Priority',
	sprint: 'Sprint',
	version: 'Version',
	component: 'Component',
	created: 'Created',
	updated: 'Updated',
	due: 'Due date',
	resolution: 'Resolution',
	points: 'Story points',
	flagged: 'Flagged',
	watching: 'Watching'
};
export const ALL_FIELDS = Object.keys(FIELD_LABEL) as FieldId[];
export const DEFAULT_FIELDS: FieldId[] = ['parent', 'assignee', 'status', 'type', 'labels'];

export interface FieldPrefs {
	fields: FieldId[];
	pinned: FieldId[];
}
const KEY = 'boardapp:filter-fields';

export function loadFieldPrefs(): FieldPrefs {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<FieldPrefs> | null;
		const ok = (a: unknown): FieldId[] => (Array.isArray(a) ? a.filter((x): x is FieldId => ALL_FIELDS.includes(x as FieldId)) : []);
		if (raw && Array.isArray(raw.fields)) return { fields: [...new Set(ok(raw.fields))], pinned: ok(raw.pinned) };
	} catch {
		/* storage unavailable or broken: defaults */
	}
	return { fields: [...DEFAULT_FIELDS], pinned: [] };
}
export function saveFieldPrefs(p: FieldPrefs): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(p));
	} catch {
		/* storage unavailable: the layout lasts until reload */
	}
}
/** Pinned fields first (in their order), then the rest. */
export function orderedFields(p: FieldPrefs): FieldId[] {
	return [...p.fields.filter((f) => p.pinned.includes(f)), ...p.fields.filter((f) => !p.pinned.includes(f))];
}
/** Move `id` to the place of `to` (drag and drop reorder). */
export function moveField(list: FieldId[], id: FieldId, to: FieldId): FieldId[] {
	const out = list.filter((x) => x !== id);
	const i = out.indexOf(to);
	out.splice(i < 0 ? out.length : i + (list.indexOf(id) < list.indexOf(to) ? 1 : 0), 0, id);
	return out;
}

/** Is a field set in the filter (for the dot next to it). */
export function fieldActive(f: UrlFilter, id: FieldId): boolean {
	const n = (a?: unknown[]) => (a?.length ?? 0) > 0;
	switch (id) {
		case 'parent': return n(f.parents);
		case 'assignee': return n(f.assignees);
		case 'status': return n(f.statuses);
		case 'type': return n(f.types);
		case 'labels': return n(f.labels);
		case 'reporter': return n(f.reporters);
		case 'priority': return n(f.priorities);
		case 'sprint': return n(f.sprints);
		case 'version': return n(f.versions);
		case 'component': return n(f.components);
		case 'created': return !!f.created;
		case 'updated': return !!f.updated;
		case 'due': return n(f.due);
		case 'resolution': return n(f.resolutions);
		case 'points': return !!f.points;
		case 'flagged': return f.flagged !== undefined;
		case 'watching': return !!f.watching;
	}
}

/* Query text from the list facets (Basic to Query keeps what the language can say). */

const q = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;
const inList = (field: string, vals: string[]) => (vals.length === 1 ? `${field} = ${vals[0]}` : `${field} in (${vals.join(', ')})`);

/** The facets the query language can express, as query text; `rest` keeps the facets it cannot. */
export function facetsToQuery(f: UrlFilter, space: Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>, items: Item[]): { query: string; rest: UrlFilter } {
	const parts: string[] = [];
	const rest: UrlFilter = { ...f };
	if (f.query?.trim()) parts.push(f.query.trim().includes(' OR ') ? `(${f.query.trim()})` : f.query.trim());
	delete rest.query;
	if (f.types?.length) {
		parts.push(inList('type', f.types.map(q)));
		delete rest.types;
	}
	if (f.statuses?.length) {
		const names = f.statuses.map((id) => space.statuses.find((s) => s.id === id)?.name).filter((x): x is string => !!x);
		if (names.length === f.statuses.length) {
			parts.push(inList('status', names.map(q)));
			delete rest.statuses;
		}
	}
	if (f.priorities?.length && !f.priorities.includes('none')) {
		const names = f.priorities.map((id) => space.priorities.find((p) => p.id === id)?.name).filter((x): x is string => !!x);
		if (names.length === f.priorities.length) {
			parts.push(inList('priority', names.map(q)));
			delete rest.priorities;
		}
	}
	if (f.assignees?.length) {
		const vals = f.assignees.filter((a) => a !== 'unassigned').map((a) => (a === 'me' ? 'currentUser()' : q(a)));
		const empty = f.assignees.includes('unassigned');
		if (vals.length && empty) parts.push(`(${inList('assignee', vals)} OR assignee is EMPTY)`);
		else if (vals.length) parts.push(inList('assignee', vals));
		else parts.push('assignee is EMPTY');
		delete rest.assignees;
	}
	if (f.labels?.length) {
		parts.push(inList('labels', f.labels.map(q)));
		delete rest.labels;
	}
	if (f.parents?.length && !f.parents.includes('none')) {
		const keys = f.parents.map((id) => items.find((i) => i.id === id)?.key).filter((x): x is string => !!x);
		if (keys.length === f.parents.length) {
			parts.push(inList('parent', keys.map(q)));
			delete rest.parents;
		}
	}
	if (f.sprints?.length && !f.sprints.includes('none')) {
		const names = f.sprints.map((id) => space.sprints.find((s) => s.id === id)?.title).filter((x): x is string => !!x);
		if (names.length === f.sprints.length) {
			parts.push(inList('sprint', names.map(q)));
			delete rest.sprints;
		}
	}
	if (f.versions?.length && !f.versions.includes('none')) {
		parts.push(inList('fixVersion', f.versions.map(q)));
		delete rest.versions;
	}
	if (f.components?.length) {
		parts.push(inList('component', f.components.map(q)));
		delete rest.components;
	}
	if (f.flagged !== undefined) {
		parts.push(`flagged = ${f.flagged}`);
		delete rest.flagged;
	}
	return { query: parts.join(' AND '), rest };
}

/* Advanced tab: condition rows joined with AND or OR. */

export type CondField = 'type' | 'status' | 'priority' | 'assignee' | 'labels' | 'parent' | 'sprint' | 'version' | 'component' | 'reporter';
export const COND_FIELDS: CondField[] = ['type', 'status', 'priority', 'assignee', 'labels', 'parent', 'sprint', 'version', 'component', 'reporter'];
/** Fields with typed values (text, dates, numbers): the query language evaluates them. */
export type TypedField = 'summary' | 'text' | 'created' | 'updated' | 'due' | 'resolved' | 'points';
export const TYPED_FIELDS: TypedField[] = ['summary', 'text', 'created', 'updated', 'due', 'resolved', 'points'];
export const TYPED_LABEL: Record<TypedField, string> = {
	summary: 'Summary',
	text: 'Text (title or description)',
	created: 'Created',
	updated: 'Updated',
	due: 'Due date',
	resolved: 'Resolved',
	points: 'Story points'
};
/** A GitHub Project custom field: `cf:<field id>`. */
export type CustomCondField = `cf:${string}`;
export type AnyCondField = CondField | TypedField | CustomCondField;
export type CondOp = RuleOp;
export interface Condition {
	field: AnyCondField;
	op: CondOp;
	value: string; // option id or name as the Basic tab stores it, text, a number or YYYY-MM-DD
}
export type ValueKind = 'option' | 'text' | 'date' | 'number';
export type CustomType = 'TEXT' | 'NUMBER' | 'DATE' | 'SINGLE_SELECT' | 'ITERATION';

export const OP_LABEL: Record<CondOp, string> = {
	is: 'is',
	isNot: 'is not',
	contains: 'contains',
	notContains: 'does not contain',
	before: 'is before',
	after: 'is after',
	gt: 'is greater than',
	lt: 'is less than',
	empty: 'is empty',
	notEmpty: 'is not empty'
};

const isCond = (f: AnyCondField): f is CondField => (COND_FIELDS as string[]).includes(f);
const isTyped = (f: AnyCondField): f is TypedField => (TYPED_FIELDS as string[]).includes(f);
export const isCustomCond = (f: AnyCondField): f is CustomCondField => f.startsWith('cf:');
/** Option fields that can be empty (an item always has a type, a status and a reporter). */
const EMPTYABLE: CondField[] = ['priority', 'assignee', 'labels', 'parent', 'sprint', 'version', 'component'];

/** What kind of value a field takes; custom fields pass their GitHub data type. */
export function valueKind(field: AnyCondField, customType?: CustomType): ValueKind {
	if (isCond(field)) return 'option';
	if (isTyped(field)) return field === 'summary' || field === 'text' ? 'text' : field === 'points' ? 'number' : 'date';
	return customType === 'NUMBER' ? 'number' : customType === 'DATE' ? 'date' : customType === 'TEXT' ? 'text' : 'option';
}

/** Operators offered for a field. */
export function opsFor(field: AnyCondField, kind: ValueKind = valueKind(field)): CondOp[] {
	if (field === 'summary' || field === 'text') return ['contains', 'notContains'];
	switch (kind) {
		case 'option':
			return isCond(field) && !EMPTYABLE.includes(field) ? ['is', 'isNot'] : ['is', 'isNot', 'empty', 'notEmpty'];
		case 'text':
			return ['contains', 'notContains', 'is', 'isNot', 'empty', 'notEmpty'];
		case 'date':
			return ['is', 'before', 'after', 'empty', 'notEmpty'];
		case 'number':
			return ['is', 'gt', 'lt', 'empty', 'notEmpty'];
	}
}

const FACET: Record<CondField, keyof UrlFilter> = {
	type: 'types',
	status: 'statuses',
	priority: 'priorities',
	assignee: 'assignees',
	labels: 'labels',
	parent: 'parents',
	sprint: 'sprints',
	version: 'versions',
	component: 'components',
	reporter: 'reporters'
};
const QFIELD: Record<CondField | TypedField, string> = {
	type: 'type',
	status: 'status',
	priority: 'priority',
	assignee: 'assignee',
	labels: 'labels',
	parent: 'parent',
	sprint: 'sprint',
	version: 'fixVersion',
	component: 'component',
	reporter: 'reporter',
	summary: 'summary',
	text: 'text',
	created: 'created',
	updated: 'updated',
	due: 'due',
	resolved: 'resolved',
	points: 'storyPoints'
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function nextDay(d: string): string {
	const t = new Date(d + 'T00:00:00Z');
	t.setUTCDate(t.getUTCDate() + 1);
	return t.toISOString().slice(0, 10);
}

/** A complete row: a value when the operator needs one (a valid date or number for those kinds). */
export function conditionReady(c: Condition, kind: ValueKind = valueKind(c.field)): boolean {
	if (valueless(c.op)) return true;
	const v = c.value.trim();
	if (!v) return false;
	if (kind === 'date' && !DAY_RE.test(v)) return false;
	if (kind === 'number' && Number.isNaN(Number(v))) return false;
	return true;
}

/** One row as query-language text (built-in fields only); null for custom fields. */
export function conditionToQuery(c: Condition, display: (f: CondField, v: string) => string = (_, v) => v): string | null {
	if (isCustomCond(c.field)) return null;
	const name = QFIELD[c.field];
	if (c.op === 'empty') return `${name} is EMPTY`;
	if (c.op === 'notEmpty') return `${name} is not EMPTY`;
	const v = c.value.trim();
	if (isCond(c.field)) {
		const val = c.field === 'assignee' && v === 'me' ? 'currentUser()' : q(display(c.field, v));
		return `${name} ${c.op === 'isNot' ? '!=' : '='} ${val}`;
	}
	switch (c.op) {
		case 'contains':
			return `${name} ~ ${q(v)}`;
		case 'notContains':
			return `${name} !~ ${q(v)}`;
		case 'before':
			return `${name} < ${v}`;
		case 'after':
			return `${name} >= ${nextDay(v)}`;
		case 'gt':
			return `${name} > ${Number(v)}`;
		case 'lt':
			return `${name} < ${Number(v)}`;
		case 'is':
			return c.field === 'points' ? `${name} = ${Number(v)}` : `${name} = ${v}`;
		default:
			return null;
	}
}

/**
 * Conditions as URL filter state. "is" / "is not" rows on option fields (AND, or OR on one field) map to
 * facets ("is not" becomes the other options of that field). Rows on text, date and number fields, and
 * empty checks, become query text; OR across fields only the query language can say, so it becomes `query`.
 * Custom field rows become `fieldRules` (always AND'ed). `options(field)` lists every value of a field;
 * `display(field, value)` gives the query-language value; `kindOf` gives custom field kinds.
 */
export function conditionsToFilter(
	conds: Condition[],
	join: 'and' | 'or',
	options: (f: CondField) => string[],
	display: (f: CondField, v: string) => string,
	kindOf: (f: AnyCondField) => ValueKind = (f) => valueKind(f)
): UrlFilter {
	const rows = conds.filter((c) => conditionReady(c, kindOf(c.field)));
	if (!rows.length) return {};
	const out: UrlFilter = {};
	const custom = rows.filter((c) => isCustomCond(c.field));
	if (custom.length)
		out.fieldRules = custom.map((c) => (valueless(c.op) ? { field: c.field.slice(3), op: c.op } : { field: c.field.slice(3), op: c.op, value: c.value.trim() }));
	const builtin = rows.filter((c) => !isCustomCond(c.field));
	const facetRow = (c: Condition): c is Condition & { field: CondField } => isCond(c.field) && (c.op === 'is' || c.op === 'isNot');
	const fields = new Set(builtin.map((c) => c.field));
	if (join === 'or' && fields.size > 1) {
		const text = builtin
			.map((c) => conditionToQuery(c, display))
			.filter(Boolean)
			.join(' OR ');
		if (text) out.query = text;
		return out;
	}
	const queryParts = builtin
		.filter((c) => !facetRow(c))
		.map((c) => conditionToQuery(c, display))
		.filter((x): x is string => !!x);
	if (queryParts.length) out.query = queryParts.join(join === 'or' ? ' OR ' : ' AND ');
	const facetRows = builtin.filter(facetRow);
	for (const field of new Set(facetRows.map((c) => c.field))) {
		const mine = facetRows.filter((c) => c.field === field);
		const all = options(field);
		let set: Set<string>;
		if (join === 'or') {
			set = new Set();
			for (const c of mine) for (const v of c.op === 'is' ? [c.value] : all.filter((x) => x !== c.value)) set.add(v);
		} else {
			set = new Set(all.length ? all : mine.map((c) => c.value));
			for (const c of mine) {
				if (c.op === 'is') set = new Set([...set].filter((x) => x === c.value));
				else set.delete(c.value);
			}
		}
		// An impossible AND (two different "is" values) matches nothing: keep a value no item has.
		(out as Record<string, unknown>)[FACET[field]] = set.size ? [...set] : ['__none__'];
	}
	return out;
}

/** The facets of a filter as AND rows, so switching to Advanced starts from what Basic shows. */
export function filterToConditions(f: UrlFilter): Condition[] {
	const out: Condition[] = [];
	for (const field of COND_FIELDS) {
		const vals = (f[FACET[field]] as string[] | undefined) ?? [];
		if (vals.length === 1) out.push({ field, op: 'is', value: vals[0]! });
	}
	for (const r of f.fieldRules ?? []) out.push({ field: `cf:${r.field}`, op: r.op, value: r.value ?? '' });
	return out;
}
