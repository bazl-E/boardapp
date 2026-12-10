/**
 * Field layout rules per work type (space config `fieldLayouts`): Required, Hide when empty and main column
 * placement. Required fields are checked when an item is created (POST /spaces/:sid/items, and the create dialog
 * through `missingRequiredFields`) and when an item moves to a done status (the shared transition checks).
 * Pure logic, unit tested.
 */
import type { FieldWrite } from './api';
import { componentAssignee } from './componentLead';
import { isFieldLabel } from './filters';

/** Fields a layout can mark Required: the ones a new item can be given in the create dialog. */
export const REQUIRABLE_FIELDS = ['description', 'assignee', 'labels', 'parent', 'sprint', 'points', 'priority', 'due', 'components'] as const;
export type RequirableField = (typeof REQUIRABLE_FIELDS)[number];
export const REQUIRABLE_LABELS: Record<RequirableField, string> = {
	description: 'Description',
	assignee: 'Assignee',
	labels: 'Labels',
	parent: 'Parent',
	sprint: 'Sprint',
	points: 'Story points',
	priority: 'Priority',
	due: 'Due date',
	components: 'Components'
};
export const isRequirable = (f: string): f is RequirableField => (REQUIRABLE_FIELDS as readonly string[]).includes(f);

export interface LayoutRules {
	order: string[];
	hidden: string[];
	required?: string[];
	hideEmpty?: string[];
	main?: string[];
}
type LayoutConfig = { fieldLayouts?: Record<string, LayoutRules> };

/** The layout for a work type (case-insensitive name), or null. */
export function layoutOf(config: LayoutConfig, typeName: string | null | undefined): LayoutRules | null {
	if (!typeName || !config.fieldLayouts) return null;
	const want = typeName.toLowerCase();
	for (const [name, l] of Object.entries(config.fieldLayouts)) if (name.toLowerCase() === want) return l;
	return null;
}

/** Required fields of a work type, in the standard order. */
export function requiredFor(config: LayoutConfig, typeName: string | null | undefined): RequirableField[] {
	const want = new Set(layoutOf(config, typeName)?.required ?? []);
	return REQUIRABLE_FIELDS.filter((f) => want.has(f));
}

/** What a create request (or the create dialog's form) gives a new item. Same shape as the POST body. */
export interface CreateValues {
	body?: string | null;
	fields?: FieldWrite[];
	assignees?: string[] | null;
	labels?: string[] | null;
	parentId?: string | null;
}

type CreateConfig = LayoutConfig & {
	defaultPriority?: string | null;
	components?: Record<string, { lead?: string | null; defaultAssignee?: string | null }>;
};

const hasField = (fields: FieldWrite[] | undefined, f: FieldWrite['field']) => (fields ?? []).some((w) => w.field === f && w.value !== null && w.value !== '');
const plain = (labels: string[] | null | undefined) => (labels ?? []).filter((l) => !isFieldLabel(l));
const components = (labels: string[] | null | undefined) => (labels ?? []).filter((l) => l.toLowerCase().startsWith('component:'));

/**
 * Required fields the new item would be missing, as field ids. The space's default priority and the component lead
 * (both filled in by the server) count as given. The create dialog calls this before it sends the request.
 */
export function missingRequiredFields(config: CreateConfig, typeName: string | null | undefined, v: CreateValues): RequirableField[] {
	return requiredFor(config, typeName).filter((f) => {
		switch (f) {
			case 'description':
				return !(v.body ?? '').trim();
			case 'assignee':
				return !(v.assignees ?? []).length && !componentAssignee(config.components, v.labels ?? undefined);
			case 'labels':
				return !plain(v.labels).length;
			case 'components':
				return !components(v.labels).length;
			case 'parent':
				return !v.parentId;
			case 'priority':
				return !hasField(v.fields, 'priority') && !config.defaultPriority;
			case 'sprint':
			case 'points':
			case 'due':
				return !hasField(v.fields, f);
		}
	});
}

/** An existing item's values for the required check (Item fields; `body` from the issue when known). */
export interface ItemValues {
	body?: string | null;
	assignees: { login: string }[];
	labels: { name: string }[];
	parentId: string | null;
	sprintId: string | null;
	points: number | null;
	priorityId: string | null;
	dueDate: string | null;
}

/** Required fields an existing item leaves empty. `body` undefined means unknown, and then the description is not checked. */
export function missingOnItem(config: LayoutConfig, typeName: string | null | undefined, it: ItemValues): RequirableField[] {
	const labels = it.labels.map((l) => l.name);
	return requiredFor(config, typeName).filter((f) => {
		switch (f) {
			case 'description':
				return it.body !== undefined && !(it.body ?? '').trim();
			case 'assignee':
				return !it.assignees.length;
			case 'labels':
				return !plain(labels).length;
			case 'components':
				return !components(labels).length;
			case 'parent':
				return !it.parentId;
			case 'sprint':
				return !it.sprintId;
			case 'points':
				return it.points === null;
			case 'priority':
				return !it.priorityId;
			case 'due':
				return !it.dueDate;
		}
	});
}

const listText = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** "Priority and Due date are required for Bug items." */
export function requiredMessage(missing: RequirableField[], typeName: string | null | undefined): string {
	const names = listText(missing.map((f) => REQUIRABLE_LABELS[f]));
	return `${names} ${missing.length > 1 ? 'are' : 'is'} required for ${typeName ?? 'these'} items`;
}

/** Drop rule entries that name fields the layout does not know, and Required entries that cannot be required. */
export function cleanRules(l: LayoutRules, known: string[]): LayoutRules {
	const k = new Set(known);
	const out: LayoutRules = { order: l.order, hidden: l.hidden };
	const req = (l.required ?? []).filter(isRequirable);
	const hide = (l.hideEmpty ?? []).filter((f) => k.has(f));
	const main = (l.main ?? []).filter((f) => k.has(f));
	if (req.length) out.required = [...new Set(req)];
	if (hide.length) out.hideEmpty = [...new Set(hide)];
	if (main.length) out.main = [...new Set(main)];
	return out;
}
