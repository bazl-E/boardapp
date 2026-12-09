// Sprint burndown over working days. Pure: pass `now`. Uses the items' facts (created, resolved) from aggregate.ts.
import type { Item, Sprint, WorkingDays } from '../domain';
import type { ItemFacts } from './aggregate';
import { dayKey } from './aggregate';
import { workingDaysBetween } from './workdays';

const DAY = 86_400_000;
const dayStart = (key: string) => Date.parse(`${key}T00:00:00Z`);

export type BurndownUnit = 'points' | 'count';

export interface BurndownPoint {
	day: string;
	/** Work left at the end of the day; null for days still to come. */
	remaining: number | null;
	/** Where the ideal line is at the end of the day. */
	ideal: number;
	/** Work added to the sprint that day (items created after the sprint started). */
	added: number;
	/** Work finished that day. */
	done: number;
}

export interface Burndown {
	sprintId: string;
	unit: BurndownUnit;
	/** Work in the sprint when it started. */
	initial: number;
	/** Work in the sprint now (initial plus everything added). */
	scope: number;
	/** Work left now. */
	remaining: number;
	points: BurndownPoint[];
	/** Days with a scope change, for markers. */
	changes: { day: string; added: number }[];
}

const sprintLastDay = (s: Pick<Sprint, 'startDate' | 'duration'>) => dayKey(dayStart(s.startDate) + (s.duration - 1) * DAY);

/**
 * Remaining work per working day of a sprint, by the items' current Sprint value (GitHub keeps no history of the
 * Sprint field). Items created after the sprint started count as scope added on the working day they were created
 * (a day off rolls forward to the next working day). With no working day in the sprint, every day counts.
 */
export function sprintBurndown(sprint: Sprint, items: Item[], facts: Map<string, ItemFacts>, wd: WorkingDays, now: number, unit: BurndownUnit = 'points'): Burndown {
	const last = sprintLastDay(sprint);
	let days = workingDaysBetween(wd, sprint.startDate, last);
	if (!days.length) days = workingDaysBetween({ weekdays: [0, 1, 2, 3, 4, 5, 6], nonWorking: [] }, sprint.startDate, last);
	const value = (it: Item) => (unit === 'points' ? (it.points ?? 0) : 1);
	const mine = items.filter((it) => it.sprintId === sprint.id);
	const start = dayStart(sprint.startDate);
	const today = dayKey(now);
	const endOf = (d: string) => dayStart(d) + DAY;
	// The working day an instant belongs to: the first working day whose end is after it.
	const bucket = (t: number) => days.find((d) => t < endOf(d)) ?? null;

	let initial = 0;
	const added = new Map<string, number>();
	const done = new Map<string, number>();
	for (const it of mine) {
		const f = facts.get(it.id);
		const v = value(it);
		const created = f?.created ?? start;
		if (created < start) initial += v;
		else {
			const b = bucket(created);
			if (b) added.set(b, (added.get(b) ?? 0) + v);
		}
		if (f?.resolved != null && f.resolved >= start) {
			const b = bucket(f.resolved);
			if (b) done.set(b, (done.get(b) ?? 0) + v);
		}
	}
	// Items already done before the sprint started do not count as work to do.
	for (const it of mine) {
		const f = facts.get(it.id);
		if (f?.resolved != null && f.resolved < start && (f.created ?? start) < start) initial -= value(it);
	}

	const n = days.length;
	let left = initial;
	const points: BurndownPoint[] = days.map((d, i) => {
		const a = added.get(d) ?? 0;
		const dn = done.get(d) ?? 0;
		left += a - dn;
		const ideal = n <= 1 ? 0 : initial * (1 - i / (n - 1));
		return { day: d, remaining: d <= today ? round(left) : null, ideal: round(ideal), added: round(a), done: round(dn) };
	});
	const scope = initial + [...added.values()].reduce((x, y) => x + y, 0);
	const doneAll = mine.reduce((acc, it) => {
		const f = facts.get(it.id);
		return f?.resolved != null && f.resolved <= now ? acc + value(it) : acc;
	}, 0);
	const doneBefore = mine.reduce((acc, it) => {
		const f = facts.get(it.id);
		return f?.resolved != null && f.resolved < start && (f.created ?? start) < start ? acc + value(it) : acc;
	}, 0);
	return {
		sprintId: sprint.id,
		unit,
		initial: round(initial),
		scope: round(scope),
		remaining: round(scope - (doneAll - doneBefore)),
		points,
		changes: points.filter((p) => p.added > 0).map((p) => ({ day: p.day, added: p.added }))
	};
}

const round = (v: number) => Math.round(v * 100) / 100;

/** The sprint a burndown shows by default: the active one, else the latest started one. */
export function defaultBurndownSprint(sprints: Sprint[], now: number): Sprint | null {
	const today = dayKey(now);
	const ordered = [...sprints].sort((a, b) => a.startDate.localeCompare(b.startDate));
	return ordered.find((s) => s.state === 'active') ?? [...ordered].reverse().find((s) => s.startDate <= today && s.state !== 'future') ?? null;
}

export const burndownCsv = (b: Burndown): (string | number)[][] => [
	['Day', b.unit === 'points' ? 'Remaining points' : 'Remaining items', 'Ideal', 'Added', 'Done'],
	...b.points.map((p) => [p.day, p.remaining ?? '', p.ideal, p.added, p.done])
];
