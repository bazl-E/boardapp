// Work log and time tracking (wave 5, batch G): durations like "1w 2d 3h 30m", the comment marker that holds a
// work log entry, the totals recounted from the entries, the time report groups, and the route contract.
//
// Each entry is a GitHub comment on the issue: a hidden marker with the exact numbers, then a line people can read
// ("Logged 2h 30m on 10 Dec: note"). The totals live in three Project NUMBER fields (hours): Original estimate,
// Time spent and Remaining. The comments are the source of truth; the fields can always be recounted from them.
import { z } from 'zod';
import { IsoDate, User } from './domain';
import { toCsv } from './reports/csv';

/* ---------- durations ---------- */

/** A working day is 8 hours and a week 5 days (the usual time tracking defaults). */
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 8;
export const DAYS_PER_WEEK = 5;
const UNIT: Record<string, number> = { w: DAYS_PER_WEEK * HOURS_PER_DAY * 60, d: HOURS_PER_DAY * 60, h: 60, m: 1 };
/** Most minutes one entry may log (a year of working weeks), so a typo cannot wreck the totals. */
export const MAX_ENTRY_MINUTES = 52 * UNIT.w!;

/**
 * "1w 2d 3h 30m" (any subset, in any order, with or without spaces; decimals like "1.5h" allowed) to minutes.
 * A bare number means hours. Null when the text is empty, not a duration, or rounds to less than a minute.
 */
export function parseDuration(text: string): number | null {
	const s = text.trim().toLowerCase();
	if (!s) return null;
	if (/^\d+(\.\d+)?$/.test(s)) return finish(Number(s) * 60);
	const re = /(\d+(?:\.\d+)?)\s*([wdhm])/g;
	let total = 0;
	let used = '';
	const seen = new Set<string>();
	for (const m of s.matchAll(re)) {
		if (seen.has(m[2]!)) return null; // "2h 3h" is a typo, not 5h
		seen.add(m[2]!);
		total += Number(m[1]) * UNIT[m[2]!]!;
		used += m[0];
	}
	// Everything but spaces must have been part of a number-and-unit pair.
	if (used.replace(/\s+/g, '') !== s.replace(/\s+/g, '')) return null;
	return finish(total);
}
const finish = (min: number) => {
	const r = Math.round(min);
	return r >= 1 && r <= MAX_ENTRY_MINUTES ? r : null;
};

/** Minutes as "1w 2d 3h 30m" (largest units first, zero parts left out); 0 is "0m". */
export function formatDuration(minutes: number): string {
	let m = Math.max(0, Math.round(minutes));
	if (!m) return '0m';
	const out: string[] = [];
	for (const u of ['w', 'd', 'h', 'm'] as const) {
		const n = Math.floor(m / UNIT[u]!);
		if (n) out.push(`${n}${u}`);
		m -= n * UNIT[u]!;
	}
	return out.join(' ');
}

/** Minutes to the hours a Project NUMBER field holds (two decimals), and back. */
export const toHours = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;
export const fromHours = (hours: number): number => Math.round(hours * 60);

/* ---------- the comment marker ---------- */

/** The time tracking fields, created in the space's Project the first time someone logs work or sets an estimate. */
export const TIME_FIELDS = { estimate: 'Original estimate', spent: 'Time spent', remaining: 'Remaining' } as const;
export type TimeFieldKey = keyof typeof TIME_FIELDS;
export const TIME_FIELD_KEYS = Object.keys(TIME_FIELDS) as TimeFieldKey[];

/** Which time field a Project field is (by name, case-insensitive, NUMBER fields only), or null. */
export function timeFieldKey(f: { name: string; dataType: string }): TimeFieldKey | null {
	if (f.dataType !== 'NUMBER') return null;
	const n = f.name.trim().toLowerCase();
	return TIME_FIELD_KEYS.find((k) => TIME_FIELDS[k].toLowerCase() === n) ?? null;
}

/** What the hidden marker holds: minutes spent, date started, the remaining time set with this entry (minutes; absent = reduce automatically), who logged it. */
export interface WorklogMeta {
	m: number;
	d: string;
	r?: number;
	a: string;
}

const MARKER_RE = /^\s*<!-- boardapp:worklog (\{[^<>]*\}) -->[ \t]*\r?\n?/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-10" as "10 Dec" (and the year when it is not `thisYear`). */
export function shortDate(iso: string, thisYear?: number): string {
	const [y, mo, d] = iso.split('-').map(Number) as [number, number, number];
	const base = `${d} ${MONTHS[mo - 1] ?? ''}`;
	return thisYear !== undefined && y !== thisYear ? `${base} ${y}` : base;
}

/** A single line of note text: the human line must stay one paragraph, and a note cannot fake a marker. */
export function cleanNote(note: string): string {
	return note.replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
}
export const MAX_NOTE = 1000;

/** The comment body of a work log entry: the marker, then "Logged 2h 30m on 10 Dec: note". */
export function worklogBody(meta: WorklogMeta, note: string, thisYear?: number): string {
	const m: WorklogMeta = { m: meta.m, d: meta.d, ...(meta.r !== undefined ? { r: meta.r } : {}), a: meta.a };
	const text = cleanNote(note);
	const rem = meta.r !== undefined ? ` (remaining set to ${formatDuration(meta.r)})` : '';
	return `<!-- boardapp:worklog ${JSON.stringify(m)} -->\nLogged ${formatDuration(meta.m)} on ${shortDate(meta.d, thisYear)}${rem}${text ? `: ${text}` : ''}`;
}

/** Is this comment body a work log entry? */
export const isWorklogBody = (body: string): boolean => MARKER_RE.test(body);

/** The marker of a work log comment and its note, or null for an ordinary comment (or a broken marker). */
export function parseWorklog(body: string): { meta: WorklogMeta; note: string } | null {
	const m = MARKER_RE.exec(body);
	if (!m) return null;
	let raw: unknown;
	try {
		raw = JSON.parse(m[1]!);
	} catch {
		return null;
	}
	const o = raw as Partial<WorklogMeta>;
	if (!o || typeof o !== 'object' || !Number.isInteger(o.m) || o.m! < 1 || o.m! > MAX_ENTRY_MINUTES) return null;
	if (typeof o.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.d)) return null;
	if (o.r !== undefined && (!Number.isInteger(o.r) || o.r < 0)) return null;
	const meta: WorklogMeta = { m: o.m!, d: o.d, ...(o.r !== undefined ? { r: o.r } : {}), a: typeof o.a === 'string' ? o.a.slice(0, 39) : '' };
	// The note is what follows the colon of the human line ("Logged ... on 10 Dec: note").
	const rest = body.slice(m[0].length);
	const colon = /^Logged [^\n:]*?: ?(.*)$/s.exec(rest.trim());
	return { meta, note: colon ? colon[1]!.trim() : '' };
}

/* ---------- totals ---------- */

export interface CountEntry {
	minutes: number;
	/** Remaining set with this entry (minutes), or null: reduce automatically. */
	remaining: number | null;
	/** When the entry was logged (the comment's creation time): entries count in this order. */
	createdAt: string;
}

/**
 * Totals from the entries. Time spent is the sum. Remaining starts at the estimate and goes down by each entry
 * (never below 0); an entry that set the remaining time starts the count again from its value. No estimate and no
 * set value: remaining is unknown (null).
 */
export function recount(entries: CountEntry[], estimate: number | null): { spent: number; remaining: number | null } {
	const sorted = [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	let spent = 0;
	let remaining = estimate;
	for (const e of sorted) {
		spent += e.minutes;
		if (e.remaining !== null) remaining = e.remaining;
		else if (remaining !== null) remaining = Math.max(0, remaining - e.minutes);
	}
	return { spent, remaining };
}

/** Do the stored field values (hours) match the counted totals (minutes)? Within half a minute, as hours keep two decimals. */
export function totalsMatch(stored: { spent: number | null; remaining: number | null }, counted: { spent: number; remaining: number | null }): boolean {
	const near = (h: number | null, m: number | null, zeroIsEmpty: boolean) => {
		if (m === null || (zeroIsEmpty && m === 0)) return h === null || h === 0;
		return h !== null && Math.abs(h * 60 - m) <= 0.6;
	};
	return near(stored.spent, counted.spent, true) && near(stored.remaining, counted.remaining, false);
}

/** The share of the bar each part takes (logged, remaining) and whether the work ran over the estimate. */
export function timeBar(t: { estimate: number | null; spent: number | null; remaining: number | null }): { logged: number; left: number; over: boolean } {
	const spent = t.spent ?? 0;
	const left = t.remaining ?? Math.max(0, (t.estimate ?? 0) - spent);
	const whole = Math.max(spent + left, t.estimate ?? 0, 1);
	return { logged: spent / whole, left: left / whole, over: t.estimate !== null && spent + left > t.estimate };
}

/* ---------- contract ---------- */

/** Time totals in minutes; null = not set. */
export const TimeTotals = z.object({ estimate: z.number().nullable(), spent: z.number().nullable(), remaining: z.number().nullable() });
export type TimeTotals = z.infer<typeof TimeTotals>;

export const WorklogEntry = z.object({
	/** The GitHub comment id. */
	id: z.string(),
	author: User.nullable(),
	minutes: z.number().int().positive(),
	started: IsoDate,
	/** Remaining time set with this entry (minutes), or null when it reduced the remaining time automatically. */
	remaining: z.number().int().nonnegative().nullable(),
	note: z.string(),
	createdAt: z.string(),
	updatedAt: z.string(),
	/** The signed-in person may edit and delete it (their own entry, or a space admin). */
	canEdit: z.boolean()
});
export type WorklogEntry = z.infer<typeof WorklogEntry>;

export const WorklogState = z.object({
	/** Entries, oldest first. */
	entries: z.array(WorklogEntry),
	/** The stored field values (minutes). */
	totals: TimeTotals,
	/** Time spent and remaining counted from the entries (with the stored estimate). */
	counted: z.object({ spent: z.number(), remaining: z.number().nullable() }),
	/** Which of the three Project fields exist. */
	fields: z.object({ estimate: z.boolean(), spent: z.boolean(), remaining: z.boolean() }),
	/** The person may log work (write access to the space). */
	canLog: z.boolean(),
	/** The person may recount the totals and edit anyone's entries (space admin). */
	canAdmin: z.boolean()
});
export type WorklogState = z.infer<typeof WorklogState>;

export const WorklogInput = z.object({
	sid: z.string(),
	minutes: z.number().int().min(1).max(MAX_ENTRY_MINUTES),
	started: IsoDate,
	/** Set the remaining time to this many minutes; absent or null reduces it automatically. */
	remaining: z.number().int().min(0).max(MAX_ENTRY_MINUTES * 10).nullable().optional(),
	note: z.string().max(MAX_NOTE).default('')
});
export type WorklogInput = z.input<typeof WorklogInput>;

export const WorklogWrite = z.object({
	entry: WorklogEntry.nullable(),
	totals: TimeTotals,
	/** The stored totals did not match the entries before this change and were recounted. */
	recounted: z.boolean(),
	/** Time fields made in the Project by this change. */
	created: z.array(z.string())
});
export type WorklogWrite = z.infer<typeof WorklogWrite>;

/** One entry of the time report (the space's work log, read from the items that have time logged). */
export const ReportWorklog = z.object({
	itemId: z.string(),
	key: z.string(),
	title: z.string(),
	sprintId: z.string().nullable(),
	login: z.string(),
	minutes: z.number().int(),
	started: IsoDate
});
export type ReportWorklog = z.infer<typeof ReportWorklog>;

/** Most items the time report reads entries from (the ones with time logged, 100 per GitHub call). */
export const WORKLOG_REPORT_MAX_ITEMS = 1000;

const Iid = z.object({ iid: z.string() });
const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };

export const worklogRouteShapes = {
	'GET /items/:iid/worklog': r({ params: Iid, query: z.object({ sid: z.string() }), response: WorklogState }),
	'POST /items/:iid/worklog': r({ params: Iid, body: WorklogInput, response: WorklogWrite }),
	'PATCH /items/:iid/worklog/:cid': r({ params: z.object({ iid: z.string(), cid: z.string() }), body: WorklogInput, response: WorklogWrite }),
	'DELETE /items/:iid/worklog/:cid': r({ params: z.object({ iid: z.string(), cid: z.string() }), query: z.object({ sid: z.string() }), response: WorklogWrite }),
	/** Original estimate in minutes (null clears it). */
	'PUT /items/:iid/estimate': r({ params: Iid, body: z.object({ sid: z.string(), minutes: z.number().int().min(1).max(MAX_ENTRY_MINUTES * 10).nullable() }), response: WorklogWrite }),
	/** Space admins: write the totals counted from the entries. */
	'POST /items/:iid/worklog/recount': r({ params: Iid, body: z.object({ sid: z.string() }), response: WorklogWrite }),
	/** The time report: entries of the items with time logged. `partial` when more items had time than one report reads. */
	'GET /spaces/:sid/worklog': r({
		params: z.object({ sid: z.string() }),
		response: z.object({ entries: z.array(ReportWorklog), partial: z.boolean() })
	})
};

/* ---------- time report ---------- */

export interface TimeReportRow {
	key: string;
	label: string;
	minutes: number;
	entries: number;
}

/** Entries grouped by person and by sprint (most time first), and the person-by-sprint table. */
export function timeReport(entries: ReportWorklog[], sprintName: (id: string | null) => string) {
	const add = (m: Map<string, TimeReportRow>, key: string, label: string, minutes: number) => {
		const row = m.get(key) ?? { key, label, minutes: 0, entries: 0 };
		row.minutes += minutes;
		row.entries++;
		m.set(key, row);
	};
	const people = new Map<string, TimeReportRow>();
	const sprints = new Map<string, TimeReportRow>();
	const cells = new Map<string, number>();
	let total = 0;
	for (const e of entries) {
		const sk = e.sprintId ?? '';
		add(people, e.login, e.login, e.minutes);
		add(sprints, sk, sprintName(e.sprintId), e.minutes);
		cells.set(`${e.login}\u0000${sk}`, (cells.get(`${e.login}\u0000${sk}`) ?? 0) + e.minutes);
		total += e.minutes;
	}
	const order = (m: Map<string, TimeReportRow>) => [...m.values()].sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label));
	return { people: order(people), sprints: order(sprints), cell: (login: string, sprintKey: string) => cells.get(`${login}\u0000${sprintKey}`) ?? 0, total };
}

/** The time report entries as CSV: person, sprint, item, date started, hours (formula-like text defused by toCsv). */
export function timeReportCsv(entries: ReportWorklog[], sprintName: (id: string | null) => string): string {
	const rows = [...entries].sort((a, b) => a.login.localeCompare(b.login) || a.started.localeCompare(b.started) || a.key.localeCompare(b.key));
	return toCsv([['Person', 'Sprint', 'Key', 'Summary', 'Date started', 'Hours'], ...rows.map((e) => [e.login, sprintName(e.sprintId), e.key, e.title, e.started, toHours(e.minutes)])]);
}
