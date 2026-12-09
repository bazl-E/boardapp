// Working days: which weekdays count, and dates that never count (holidays). Pure, UTC day keys.
import type { WorkingDays } from '../domain';

const DAY = 86_400_000;
/** Monday to Friday, by `Date.getUTCDay()` (0 = Sunday). */
export const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5] as const;
export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const dayStart = (key: string) => Date.parse(`${key}T00:00:00Z`);
const keyOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A calendar that treats every day as a working day (what reports did before working days existed). */
export const ALL_DAYS: WorkingDays = { weekdays: [0, 1, 2, 3, 4, 5, 6], nonWorking: [] };

/** The space's working days, or every day when the space has none set. */
export const workingDaysOf = (config: { workingDays?: WorkingDays | null } | null | undefined): WorkingDays => config?.workingDays ?? ALL_DAYS;

export interface Calendar {
	isWorking(day: string): boolean;
}

export function calendar(wd: WorkingDays): Calendar {
	const weekdays = new Set(wd.weekdays);
	const off = new Set(wd.nonWorking);
	// A calendar with no working weekday at all would make every count zero; treat it as every day.
	const none = weekdays.size === 0;
	return { isWorking: (day) => none || (weekdays.has(new Date(dayStart(day)).getUTCDay()) && !off.has(day)) };
}

/** Working day keys from `from` to `to`, both included. */
export function workingDaysBetween(wd: WorkingDays, from: string, to: string): string[] {
	const cal = calendar(wd);
	const out: string[] = [];
	for (let t = dayStart(from), end = dayStart(to), n = 0; t <= end && n < 2000; t += DAY, n++) {
		const k = keyOf(t);
		if (cal.isWorking(k)) out.push(k);
	}
	return out;
}

/** Working days left in a period ending on `end` (included), counted from `today` (included). Negative when past the end: calendar days over. */
export function workingDaysLeft(wd: WorkingDays, today: string, end: string): number {
	if (today > end) return -Math.round((dayStart(today) - dayStart(end)) / DAY);
	return workingDaysBetween(wd, today, end).length;
}

/**
 * Working time between two instants, in days: the parts of each working day that fall between them.
 * With every day working this equals `(to - from) / DAY`.
 */
export function workingDuration(wd: WorkingDays, from: number, to: number): number {
	if (to <= from) return 0;
	const cal = calendar(wd);
	let ms = 0;
	let t = dayStart(keyOf(from));
	for (let n = 0; t < to && n < 5000; t += DAY, n++) {
		if (!cal.isWorking(keyOf(t))) continue;
		const lo = Math.max(t, from);
		const hi = Math.min(t + DAY, to);
		if (hi > lo) ms += hi - lo;
	}
	return ms / DAY;
}

/** Parse a list of dates typed by a person (comma, space or newline separated), keeping valid unique `YYYY-MM-DD` in order. */
export function parseDates(text: string): { dates: string[]; bad: string[] } {
	const dates: string[] = [];
	const bad: string[] = [];
	for (const raw of text.split(/[\s,;]+/)) {
		const v = raw.trim();
		if (!v) continue;
		if (/^\d{4}-\d{2}-\d{2}$/.test(v) && keyOf(dayStart(v)) === v) {
			if (!dates.includes(v)) dates.push(v);
		} else bad.push(v);
	}
	return { dates: dates.sort(), bad };
}
