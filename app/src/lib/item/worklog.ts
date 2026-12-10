// Work log in the app (wave 5, batch G): the time fields among the space's custom fields, an item's totals from
// its field values, the Log work form's checks, and the cache updates after a work log write.
import type { CustomField, Item, ItemDetail, TimeFieldKey, TimeTotals, WorklogState, WorklogWrite } from '@boardapp/shared';
import { formatDuration, fromHours, parseDuration, timeFieldKey } from '@boardapp/shared';
import type { QueryClient } from '@tanstack/svelte-query';
import { qk } from '#lib/queries.js';

export type TimeIds = Partial<Record<TimeFieldKey, string>>;

/** The time fields (Original estimate, Time spent, Remaining) among the custom fields, by key. */
export function timeFieldIds(fields: CustomField[]): TimeIds {
	const out: TimeIds = {};
	for (const f of fields) {
		const k = timeFieldKey(f);
		if (k && !out[k]) out[k] = f.id;
	}
	return out;
}

/** Is this custom field one of the time fields (shown in the time tracking bar, not in More fields)? */
export const isTimeField = (f: Pick<CustomField, 'name' | 'dataType'>) => timeFieldKey(f) !== null;

/** An item's totals in minutes, from its custom field values (hours). */
export function itemTime(it: Pick<Item, 'custom'>, ids: TimeIds): TimeTotals {
	const num = (fid: string | undefined) => {
		const v = fid ? it.custom?.[fid] : undefined;
		return typeof v === 'number' ? fromHours(v) : null;
	};
	return { estimate: num(ids.estimate), spent: num(ids.spent), remaining: num(ids.remaining) };
}

/** A duration in minutes as text, or a dash for none. */
export const durationText = (m: number | null | undefined) => (m === null || m === undefined ? '' : formatDuration(m));

/** Query key of an item's work log. */
export const worklogKey = (iid: string) => ['worklog', iid] as const;

/** What the Log work form holds (as typed). */
export interface LogForm {
	spent: string;
	started: string;
	mode: 'auto' | 'set';
	remaining: string;
	note: string;
}

/** The form checked: the request body, or the first problem to show. */
export function checkLogForm(f: LogForm): { ok: true; minutes: number; started: string; remaining: number | null; note: string } | { ok: false; field: 'spent' | 'started' | 'remaining'; error: string } {
	const minutes = parseDuration(f.spent);
	if (minutes === null) return { ok: false, field: 'spent', error: 'Enter the time spent, like 2h 30m (w weeks, d days, h hours, m minutes).' };
	if (!/^\d{4}-\d{2}-\d{2}$/.test(f.started)) return { ok: false, field: 'started', error: 'Pick the date you started.' };
	let remaining: number | null = null;
	if (f.mode === 'set') {
		const t = f.remaining.trim();
		remaining = t === '0' || /^0+\s*[wdhm]?$/i.test(t) ? 0 : parseDuration(t);
		if (remaining === null) return { ok: false, field: 'remaining', error: 'Enter the time remaining, like 1d 4h, or 0 when the work is done.' };
	}
	return { ok: true, minutes, started: f.started, remaining, note: f.note.trim() };
}

/** Today as YYYY-MM-DD in the person's own time zone (the date the work started defaults to it). */
export function todayLocal(now = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Hours with up to two decimals, as the time fields hold them. */
const hours = (m: number | null) => (m === null ? undefined : Math.round((m / 60) * 100) / 100);

/**
 * After a work log write: put the new totals on the cached item (list and detail) so the bar and the list columns
 * update at once, and refetch the work log, the comments and the custom fields (a time field may be new).
 */
export function applyWorklogWrite(qc: QueryClient, sid: string, iid: string, out: WorklogWrite, ids: TimeIds): void {
	if (out.created.length) qc.invalidateQueries({ queryKey: ['custom-fields', sid] });
	const patch = <T extends Pick<Item, 'id' | 'custom'>>(x: T): T => {
		if (x.id !== iid) return x;
		const custom = { ...(x.custom ?? {}) };
		for (const k of ['estimate', 'spent', 'remaining'] as const) {
			const fid = ids[k];
			if (!fid) continue;
			const h = hours(out.totals[k]);
			if (h === undefined || (k === 'spent' && h === 0)) delete custom[fid];
			else custom[fid] = h;
		}
		return { ...x, custom: Object.keys(custom).length ? custom : undefined };
	};
	qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map(patch));
	qc.setQueryData<ItemDetail>(qk.item(iid), (old) => (old ? patch(old) : old));
	qc.setQueryData<WorklogState>(worklogKey(iid), (old) => (old ? { ...old, totals: out.totals } : old));
	qc.invalidateQueries({ queryKey: worklogKey(iid) });
	qc.invalidateQueries({ queryKey: qk.comments(iid) });
	if (!Object.keys(ids).length || out.created.length) qc.invalidateQueries({ queryKey: qk.item(iid) });
}
