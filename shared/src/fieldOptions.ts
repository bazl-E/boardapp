/**
 * Builders for `updateProjectV2Field` inputs.
 *
 * GitHub replaces the WHOLE single-select option list (and the whole iteration list) on update.
 * Any existing id left out is deleted, and every item holding it loses its value. So every
 * update is built here from a fresh read of the field, and an existing id can only disappear
 * when the caller names it in `deletes`. Anything else throws FieldOptionsError.
 */

export type OptionColor = 'GRAY' | 'BLUE' | 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PINK' | 'PURPLE';
export const OPTION_COLORS: readonly OptionColor[] = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE'];

/** An option as read from GitHub. */
export interface SelectOption {
	id: string;
	name: string;
	color: OptionColor;
	description: string;
}
/** An option in the desired list: `id` set for existing options, absent for new ones. */
export interface DesiredOption {
	id?: string;
	name: string;
	color?: OptionColor;
	description?: string;
}
/** GitHub `ProjectV2SingleSelectFieldOptionInput`. */
export interface SelectOptionInput {
	id?: string;
	name: string;
	color: OptionColor;
	description: string;
}

export class FieldOptionsError extends Error {
	constructor(
		message: string,
		public code: 'dropped_id' | 'unknown_id' | 'duplicate_id' | 'duplicate_name' | 'empty_name' | 'empty_list'
	) {
		super(message);
		this.name = 'FieldOptionsError';
	}
}

/**
 * Full replacement list from the current options and the desired list.
 * Order of the result = order of `desired`.
 */
export function buildSelectOptions(current: SelectOption[], desired: DesiredOption[], deletes: string[] = []): SelectOptionInput[] {
	const byId = new Map(current.map((o) => [o.id, o]));
	const del = new Set(deletes);
	const seenIds = new Set<string>();
	const seenNames = new Set<string>();
	const out: SelectOptionInput[] = [];
	for (const d of desired) {
		const name = d.name.trim();
		if (!name) throw new FieldOptionsError('Option name is empty', 'empty_name');
		const lname = name.toLowerCase();
		if (seenNames.has(lname)) throw new FieldOptionsError(`Duplicate option name "${name}"`, 'duplicate_name');
		seenNames.add(lname);
		if (d.id !== undefined) {
			const cur = byId.get(d.id);
			if (!cur) throw new FieldOptionsError(`Option id ${d.id} is not on the field (stale read?)`, 'unknown_id');
			if (del.has(d.id)) throw new FieldOptionsError(`Option ${d.id} is both kept and deleted`, 'duplicate_id');
			if (seenIds.has(d.id)) throw new FieldOptionsError(`Option id ${d.id} appears twice`, 'duplicate_id');
			seenIds.add(d.id);
			out.push({ id: d.id, name, color: d.color ?? cur.color, description: d.description ?? cur.description ?? '' });
		} else {
			out.push({ name, color: d.color ?? 'GRAY', description: d.description ?? '' });
		}
	}
	for (const o of current) {
		if (!seenIds.has(o.id) && !del.has(o.id))
			throw new FieldOptionsError(`Existing option "${o.name}" (${o.id}) would be dropped; delete it explicitly`, 'dropped_id');
	}
	for (const id of del) if (!byId.has(id)) throw new FieldOptionsError(`Cannot delete unknown option ${id}`, 'unknown_id');
	if (out.length === 0) throw new FieldOptionsError('A single-select field needs at least one option', 'empty_list');
	return out;
}

const keep = (current: SelectOption[]): DesiredOption[] => current.map((o) => ({ id: o.id, name: o.name, color: o.color, description: o.description }));

export function addOption(current: SelectOption[], opt: Omit<DesiredOption, 'id'>, index = current.length): SelectOptionInput[] {
	const list = keep(current);
	list.splice(index, 0, { ...opt });
	return buildSelectOptions(current, list);
}

export function renameOption(current: SelectOption[], id: string, name: string, patch: { color?: OptionColor; description?: string } = {}): SelectOptionInput[] {
	return buildSelectOptions(
		current,
		keep(current).map((o) => (o.id === id ? { ...o, name, ...patch } : o))
	);
}

/** `orderedIds` must list every existing id exactly once. */
export function reorderOptions(current: SelectOption[], orderedIds: string[]): SelectOptionInput[] {
	const byId = new Map(keep(current).map((o) => [o.id!, o]));
	return buildSelectOptions(
		current,
		orderedIds.map((id) => {
			const o = byId.get(id);
			if (!o) throw new FieldOptionsError(`Option id ${id} is not on the field`, 'unknown_id');
			return o;
		})
	);
}

/** Deleting clears the value on every item that has it: move those items first. */
export function deleteOption(current: SelectOption[], id: string): SelectOptionInput[] {
	return buildSelectOptions(
		current,
		keep(current).filter((o) => o.id !== id),
		[id]
	);
}

/* ---------- iterations (sprints) ---------- */

export interface Iteration {
	id: string;
	title: string;
	startDate: string; // YYYY-MM-DD
	duration: number; // days
}
export interface DesiredIteration {
	id?: string;
	title: string;
	startDate: string;
	duration: number;
}
/** GitHub `ProjectV2IterationFieldConfigurationInput`. */
export interface IterationConfigInput {
	startDate: string;
	duration: number;
	iterations: { id?: string; title: string; startDate: string; duration: number }[];
}
/** A fresh read of the iteration field: GitHub splits open and completed iterations. */
export interface IterationField {
	startDate: string;
	duration: number;
	iterations: Iteration[];
	completedIterations: Iteration[];
}

/**
 * Full iteration list for `updateProjectV2Field`. `desired` covers open and completed
 * iterations alike (completed ones are kept even when the caller only edits open ones,
 * unless named in `deletes`). Result is sorted by start date.
 */
export function buildIterations(field: IterationField, desired: DesiredIteration[], deletes: string[] = []): IterationConfigInput {
	const all = [...field.completedIterations, ...field.iterations];
	const byId = new Map(all.map((i) => [i.id, i]));
	const del = new Set(deletes);
	const seen = new Set<string>();
	const out: IterationConfigInput['iterations'] = [];
	for (const d of desired) {
		if (!d.title.trim()) throw new FieldOptionsError('Sprint name is empty', 'empty_name');
		if (d.id !== undefined) {
			if (!byId.has(d.id)) throw new FieldOptionsError(`Iteration ${d.id} is not on the field (stale read?)`, 'unknown_id');
			if (del.has(d.id) || seen.has(d.id)) throw new FieldOptionsError(`Iteration ${d.id} listed twice or also deleted`, 'duplicate_id');
			seen.add(d.id);
			out.push({ id: d.id, title: d.title.trim(), startDate: d.startDate, duration: d.duration });
		} else {
			out.push({ title: d.title.trim(), startDate: d.startDate, duration: d.duration });
		}
	}
	// Completed iterations the caller did not mention are kept as they are.
	for (const c of field.completedIterations) {
		if (!seen.has(c.id) && !del.has(c.id)) {
			seen.add(c.id);
			out.push({ id: c.id, title: c.title, startDate: c.startDate, duration: c.duration });
		}
	}
	for (const i of field.iterations) {
		if (!seen.has(i.id) && !del.has(i.id))
			throw new FieldOptionsError(`Existing sprint "${i.title}" (${i.id}) would be dropped; delete it explicitly`, 'dropped_id');
	}
	for (const id of del) if (!byId.has(id)) throw new FieldOptionsError(`Cannot delete unknown iteration ${id}`, 'unknown_id');
	out.sort((a, b) => a.startDate.localeCompare(b.startDate));
	return { startDate: field.startDate, duration: field.duration, iterations: out };
}

const keepIterations = (f: IterationField): DesiredIteration[] => [...f.completedIterations, ...f.iterations].map((i) => ({ ...i }));

export function addIteration(field: IterationField, it: Omit<DesiredIteration, 'id'>): IterationConfigInput {
	return buildIterations(field, [...keepIterations(field), { ...it }]);
}

export function updateIteration(field: IterationField, id: string, patch: Partial<Omit<DesiredIteration, 'id'>>): IterationConfigInput {
	return buildIterations(
		field,
		keepIterations(field).map((i) => (i.id === id ? { ...i, ...patch } : i))
	);
}

export function deleteIteration(field: IterationField, id: string): IterationConfigInput {
	return buildIterations(
		field,
		keepIterations(field).filter((i) => i.id !== id),
		[id]
	);
}

/** Inclusive end date (YYYY-MM-DD) of an iteration. */
export function iterationEnd(startDate: string, duration: number): string {
	const d = new Date(startDate + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + duration - 1);
	return d.toISOString().slice(0, 10);
}

/** Days between two dates, inclusive (for start/end form fields to duration). */
export function durationBetween(start: string, end: string): number {
	const a = Date.parse(start + 'T00:00:00Z');
	const b = Date.parse(end + 'T00:00:00Z');
	return Math.round((b - a) / 86400000) + 1;
}
