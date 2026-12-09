/**
 * Details panel fields: the order and visibility per work type (space config `fieldLayouts`, set on the Fields
 * settings page), fields each person pins to the top (localStorage, per user), and the "Find a field" filter.
 * Pure logic, unit tested.
 */

export type FieldId = 'assignee' | 'labels' | 'parent' | 'sprint' | 'points' | 'reporter' | 'priority' | 'due' | 'components' | 'fixVersions' | 'affects' | 'start';

export const DETAIL_FIELDS: { id: FieldId; label: string }[] = [
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'labels', label: 'Labels' },
	{ id: 'parent', label: 'Parent' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'points', label: 'Story points' },
	{ id: 'reporter', label: 'Reporter' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'due', label: 'Due date' },
	{ id: 'components', label: 'Components' },
	{ id: 'fixVersions', label: 'Fix versions' },
	{ id: 'affects', label: 'Affects versions' },
	{ id: 'start', label: 'Start date' }
];

const IDS = new Set<string>(DETAIL_FIELDS.map((f) => f.id));
const isField = (x: unknown): x is FieldId => typeof x === 'string' && IDS.has(x);
export const fieldLabel = (id: FieldId) => DETAIL_FIELDS.find((f) => f.id === id)!.label;

export interface FieldLayout {
	order: string[];
	hidden: string[];
}

/** The layout for a work type (case-insensitive name), or null when the type has none. */
export function layoutFor(config: { fieldLayouts?: Record<string, FieldLayout> }, typeName: string | null | undefined): FieldLayout | null {
	if (!typeName || !config.fieldLayouts) return null;
	const want = typeName.toLowerCase();
	for (const [name, l] of Object.entries(config.fieldLayouts)) if (name.toLowerCase() === want) return l;
	return null;
}

/** Every field in layout order: the layout's order first, then fields it does not name in the default order. */
export function orderedFields(layout: FieldLayout | null): FieldId[] {
	const first = (layout?.order ?? []).filter(isField);
	return [...new Set(first), ...DETAIL_FIELDS.map((f) => f.id).filter((id) => !first.includes(id))];
}

/**
 * What the Details panel shows: pinned fields first (in the order they were pinned), then the rest in layout order.
 * Fields the layout hides are left out unless pinned; `available` drops fields that do not apply (Parent on an
 * epic, Sprint with sprints off); `query` keeps fields whose name contains it.
 */
export function arrangeFields(o: { available: FieldId[]; layout: FieldLayout | null; pinned: FieldId[]; query: string }): { pinned: FieldId[]; rest: FieldId[] } {
	const avail = new Set(o.available);
	const hidden = new Set((o.layout?.hidden ?? []).filter(isField));
	const q = o.query.trim().toLowerCase();
	const match = (id: FieldId) => !q || fieldLabel(id).toLowerCase().includes(q);
	const pinned = o.pinned.filter((id) => avail.has(id) && match(id));
	const rest = orderedFields(o.layout).filter((id) => avail.has(id) && !hidden.has(id) && !pinned.includes(id) && match(id));
	return { pinned, rest };
}

/** localStorage key for one person's pinned fields (shared by every space). */
export const pinnedFieldsKey = (login: string) => `boardapp:pinned-fields:${login || 'anon'}`;

export function loadPinned(raw: string | null): FieldId[] {
	if (!raw) return [];
	try {
		const v = JSON.parse(raw);
		return Array.isArray(v) ? [...new Set(v.filter(isField))] : [];
	} catch {
		return [];
	}
}

export function togglePin(list: FieldId[], id: FieldId): FieldId[] {
	return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Settings: move a field one place up or down in a layout order (a full order of every field). */
export function moveField(order: FieldId[], id: FieldId, dir: -1 | 1): FieldId[] {
	const i = order.indexOf(id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= order.length) return order;
	const next = [...order];
	[next[i], next[j]] = [next[j]!, next[i]!];
	return next;
}
