// Create dialog preferences, per person and per browser (localStorage, every access guarded):
// the view it opens in (full modal, compact modal, docked floating panel) and the optional fields the person hides.
// Also the pure helpers the dialog uses: recent spaces for the space picker and which fields show.

import { reverseKind, type RelKind } from './webLinks';

export type CreateView = 'full' | 'compact' | 'floating';
export const CREATE_VIEWS: { id: CreateView; name: string }[] = [
	{ id: 'full', name: 'Full view' },
	{ id: 'compact', name: 'Compact view' },
	{ id: 'floating', name: 'Floating view' }
];
export const CREATE_VIEW_STORE = 'boardapp:create-view';
export const CREATE_HIDDEN_STORE = 'boardapp:create-hidden-fields';

/** Optional fields a person may hide. Space, Work type and Summary are always shown (and Parent for a sub-task). */
export const HIDEABLE_FIELDS = [
	{ id: 'status', name: 'Status' },
	{ id: 'description', name: 'Description' },
	{ id: 'attachments', name: 'Attachments' },
	{ id: 'environment', name: 'Environment' },
	{ id: 'assignee', name: 'Assignee' },
	{ id: 'labels', name: 'Labels' },
	{ id: 'parent', name: 'Parent' },
	{ id: 'sprint', name: 'Sprint' },
	{ id: 'points', name: 'Story points' },
	{ id: 'reporter', name: 'Reporter' },
	{ id: 'priority', name: 'Priority' },
	{ id: 'due', name: 'Due date' },
	{ id: 'components', name: 'Components' },
	{ id: 'version', name: 'Fix versions' },
	{ id: 'links', name: 'Linked items' }
] as const;
export type CreateField = (typeof HIDEABLE_FIELDS)[number]['id'];
const FIELD_IDS = new Set<string>(HIDEABLE_FIELDS.map((f) => f.id));

/** What the compact view shows before "Show more fields". */
export const COMPACT_FIELDS: CreateField[] = ['description'];

function store(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}
function read(key: string): string | null {
	try {
		return store()?.getItem(key) ?? null;
	} catch {
		return null;
	}
}
function write(key: string, v: string): void {
	try {
		store()?.setItem(key, v);
	} catch {
		/* full or blocked: the choice lasts for this page only */
	}
}

export function loadCreateView(): CreateView {
	const v = read(CREATE_VIEW_STORE);
	return v === 'compact' || v === 'floating' ? v : 'full';
}
export function saveCreateView(v: CreateView): void {
	write(CREATE_VIEW_STORE, v);
}

export function loadHiddenFields(): CreateField[] {
	try {
		const v = JSON.parse(read(CREATE_HIDDEN_STORE) ?? '[]') as unknown;
		return Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && FIELD_IDS.has(x)) as CreateField[]) : [];
	} catch {
		return [];
	}
}
export function saveHiddenFields(list: CreateField[]): void {
	write(CREATE_HIDDEN_STORE, JSON.stringify([...new Set(list)].filter((x) => FIELD_IDS.has(x))));
}

/**
 * Whether the dialog shows a field. Required fields always show; hidden fields never do unless "Show more fields"
 * was pressed; the compact view shows only COMPACT_FIELDS until then.
 */
export function fieldShown(field: CreateField, o: { view: CreateView; hidden: readonly CreateField[]; showAll: boolean; required?: boolean }): boolean {
	if (o.required || o.showAll) return true;
	if (o.hidden.includes(field)) return false;
	return o.view !== 'compact' || COMPACT_FIELDS.includes(field);
}

/**
 * Spaces for the picker's Recent group: the spaces of recently viewed items, newest first, then the current
 * space when it is not already there. At most `max`.
 */
export function recentSpaces<S extends { key: string }>(spaces: readonly S[], recentKeys: readonly string[], current?: string, max = 5): S[] {
	const out: S[] = [];
	const add = (k: string | undefined) => {
		if (!k) return;
		const s = spaces.find((x) => x.key.toLowerCase() === k.toLowerCase());
		if (s && !out.includes(s)) out.push(s);
	};
	recentKeys.forEach(add);
	add(current);
	return out.slice(0, max);
}

/** Spaces matching a search by name or key (case-insensitive). */
export function matchSpaces<S extends { key: string; name: string }>(spaces: readonly S[], q: string): S[] {
	const s = q.trim().toLowerCase();
	return s ? spaces.filter((x) => x.name.toLowerCase().includes(s) || x.key.toLowerCase().includes(s)) : [...spaces];
}

/* ---------- linked items set on create ---------- */

export type CreateLinkKind = 'blocking' | 'blockedBy' | 'relates' | RelKind;
export const CREATE_LINK_KINDS: { id: CreateLinkKind; name: string }[] = [
	{ id: 'blocking', name: 'blocks' },
	{ id: 'blockedBy', name: 'is blocked by' },
	{ id: 'relates', name: 'relates to' },
	{ id: 'clones', name: 'clones' },
	{ id: 'is cloned by', name: 'is cloned by' },
	{ id: 'causes', name: 'causes' },
	{ id: 'is caused by', name: 'is caused by' },
	{ id: 'duplicates', name: 'duplicates' },
	{ id: 'is duplicated by', name: 'is duplicated by' }
];

/**
 * "Create new" from an item's link form (row 71): the person chose how the open item relates to the new one
 * ("this item is blocked by ..."), the create dialog's Linked items field reads from the new item's side.
 */
export function newItemLinkKind(fromOpenItem: CreateLinkKind): CreateLinkKind {
	if (fromOpenItem === 'blockedBy') return 'blocking';
	if (fromOpenItem === 'blocking') return 'blockedBy';
	if (fromOpenItem === 'relates') return 'relates';
	return reverseKind(fromOpenItem);
}

/**
 * The API call that links a new item to a target. Dependencies and "relates to" are GitHub relations;
 * clones and causes are body markers (`rel`, applied with setRel).
 */
export function linkCall(
	kind: CreateLinkKind,
	createdId: string,
	targetId: string
):
	| { route: 'POST /items/:iid/blocked-by' | 'POST /items/:iid/relates'; iid: string; issueId: string }
	| { rel: RelKind } {
	if (kind === 'blockedBy') return { route: 'POST /items/:iid/blocked-by', iid: createdId, issueId: targetId };
	if (kind === 'blocking') return { route: 'POST /items/:iid/blocked-by', iid: targetId, issueId: createdId };
	if (kind === 'relates') return { route: 'POST /items/:iid/relates', iid: createdId, issueId: targetId };
	return { rel: kind };
}
