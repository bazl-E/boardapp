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
		public code: 'dropped_id' | 'unknown_id' | 'duplicate_id' | 'duplicate_name' | 'empty_name' | 'empty_list' | 'duplicate_start' | 'active_overlap'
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
	// GitHub keys iterations by date: two with the same start date collapse into one and the
	// other id vanishes (with every item's Sprint value). Never send that.
	for (let k = 1; k < out.length; k++)
		if (out[k]!.startDate === out[k - 1]!.startDate)
			throw new FieldOptionsError(`Sprints "${out[k - 1]!.title}" and "${out[k]!.title}" would both start on ${out[k]!.startDate}`, 'duplicate_start');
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

/** `date` (YYYY-MM-DD) plus `n` days. */
export function addDays(date: string, n: number): string {
	const d = new Date(date + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

const allIterations = (f: IterationField): Iteration[] => [...f.completedIterations, ...f.iterations];

/** First start date on or after `from` that comes after every existing iteration (so a new sprint never overlaps one). */
export function nextFreeStart(field: IterationField, from: string): string {
	let out = from;
	for (const i of allIterations(field)) {
		const after = addDays(iterationEnd(i.startDate, i.duration), 1);
		if (after > out) out = after;
	}
	return out;
}

/**
 * Cut an iteration short so it ends on `endDate` (completing a sprint early). Keeps its id;
 * duration is at least 1 day. Returns null when it already ends on or before `endDate`.
 */
export function truncateIteration(field: IterationField, id: string, endDate: string): IterationConfigInput | null {
	const it = allIterations(field).find((i) => i.id === id);
	if (!it) throw new FieldOptionsError(`Iteration ${id} is not on the field (stale read?)`, 'unknown_id');
	if (iterationEnd(it.startDate, it.duration) <= endDate) return null;
	return updateIteration(field, id, { duration: Math.max(1, durationBetween(it.startDate, endDate)) });
}

/**
 * Iteration list for starting sprint `id` on [startDate, startDate + duration - 1], without
 * overlapping the others (GitHub drops one of two iterations that share a start date):
 * - an iteration in `activeIds` that overlaps refuses with `active_overlap`;
 * - a closed iteration (`closedIds`) that overlaps is cut to end on its completion day
 *   (`completedOn`, YYYY-MM-DD or ISO time) or the day before the requested start, whichever is
 *   earlier, at least 1 day, same id. One that still reaches the requested start (it started on
 *   or after it) moves the sprint's start to the day after its new end (the end date stays);
 * - any other (future) iteration that overlaps moves after the sprint, keeping its length.
 * Every id is kept and the list is sorted by start date. Returns the list and the dates used.
 */
export function planSprintStart(
	field: IterationField,
	id: string,
	want: { title: string; startDate: string; duration: number },
	closedIds: ReadonlySet<string>,
	activeIds: ReadonlySet<string>,
	completedOn: ReadonlyMap<string, string | null | undefined> = new Map()
): { input: IterationConfigInput; startDate: string; duration: number } {
	const all = allIterations(field);
	if (!all.some((i) => i.id === id)) throw new FieldOptionsError(`Iteration ${id} is not on the field (stale read?)`, 'unknown_id');
	const others = all.filter((i) => i.id !== id).sort((a, b) => a.startDate.localeCompare(b.startDate));
	const end = iterationEnd(want.startDate, want.duration);
	for (const o of others)
		if (activeIds.has(o.id) && iterationEnd(o.startDate, o.duration) >= want.startDate && o.startDate <= end)
			throw new FieldOptionsError(`Sprint "${o.title}" is still active until ${iterationEnd(o.startDate, o.duration)}; complete it first`, 'active_overlap');

	// Closed sprints that overlap the requested range end on their completion day or the day
	// before the requested start, whichever is earlier (at least 1 day, same id).
	const patch = new Map<string, Partial<Iteration>>();
	let start = want.startDate;
	for (const o of others) {
		if (!closedIds.has(o.id)) continue;
		const oEnd = iterationEnd(o.startDate, o.duration);
		if (oEnd < want.startDate || o.startDate > end) continue;
		const done = completedOn.get(o.id)?.slice(0, 10);
		let cutEnd = minDate(oEnd, addDays(want.startDate, -1));
		if (done) cutEnd = minDate(cutEnd, done);
		cutEnd = maxDate(cutEnd, o.startDate);
		if (cutEnd !== oEnd) patch.set(o.id, { duration: durationBetween(o.startDate, cutEnd) });
		if (cutEnd >= start) start = addDays(cutEnd, 1);
	}
	if (start > end) throw new FieldOptionsError(`Earlier sprints already cover ${want.startDate} to ${end}; pick an end date after ${addDays(start, -1)}`, 'duplicate_start');
	const duration = durationBetween(start, end);
	const newEnd = iterationEnd(start, duration);

	let nextFree = addDays(newEnd, 1);
	for (const o of others) {
		if (closedIds.has(o.id) || activeIds.has(o.id)) continue;
		const oEnd = iterationEnd(o.startDate, o.duration);
		// Overlaps the started sprint, or was pushed into by an earlier move: cascade after it.
		if ((o.startDate <= newEnd && oEnd >= start) || (o.startDate > newEnd && o.startDate < nextFree)) {
			patch.set(o.id, { startDate: nextFree });
			nextFree = addDays(nextFree, o.duration);
		}
	}
	const input = buildIterations(
		field,
		all.map((i) => (i.id === id ? { ...i, title: want.title, startDate: start, duration } : { ...i, ...patch.get(i.id) }))
	);
	return { input, startDate: start, duration };
}

const maxDate = (a: string, b: string) => (a > b ? a : b);
const minDate = (a: string, b: string) => (a < b ? a : b);

/** Ids of every iteration in a field read. */
export function iterationIds(field: IterationField): string[] {
	return allIterations(field).map((i) => i.id);
}
