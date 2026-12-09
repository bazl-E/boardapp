import type { Item, SpaceDetail } from '@boardapp/shared';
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
export interface Condition {
	field: CondField;
	op: 'is' | 'isNot';
	value: string; // option id or name, as the Basic tab stores it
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
const QFIELD: Record<CondField, string> = {
	type: 'type',
	status: 'status',
	priority: 'priority',
	assignee: 'assignee',
	labels: 'labels',
	parent: 'parent',
	sprint: 'sprint',
	version: 'fixVersion',
	component: 'component',
	reporter: 'reporter'
};

/**
 * Conditions as URL filter state. AND rows (and OR rows on one field) map to facets ("is not" becomes the
 * other options of that field); OR across fields only the query language can say, so it becomes `query`.
 * `options(field)` lists every value of a field; `display(field, value)` gives the query-language value.
 */
export function conditionsToFilter(
	conds: Condition[],
	join: 'and' | 'or',
	options: (f: CondField) => string[],
	display: (f: CondField, v: string) => string
): UrlFilter {
	const rows = conds.filter((c) => c.value);
	if (!rows.length) return {};
	const fields = new Set(rows.map((c) => c.field));
	if (join === 'or' && fields.size > 1) {
		const text = rows
			.map((c) => {
				const v = c.field === 'assignee' && c.value === 'me' ? 'currentUser()' : q(display(c.field, c.value));
				return `${QFIELD[c.field]} ${c.op === 'is' ? '=' : '!='} ${v}`;
			})
			.join(' OR ');
		return { query: text };
	}
	const out: UrlFilter = {};
	for (const field of fields) {
		const mine = rows.filter((c) => c.field === field);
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
	return out;
}
