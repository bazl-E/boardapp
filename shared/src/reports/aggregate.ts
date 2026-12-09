// Reports: pure aggregation over the space's items and their history. No I/O, no clocks (pass `now`).
import type { Item, Sprint, StatusCategory, StatusOption, WorkingDays } from '../domain';
import type { ItemHistory } from './history';
import { workingDuration } from './workdays';

const DAY = 86_400_000;

/* ---------- dates ---------- */

/** UTC day key `YYYY-MM-DD`. */
export const dayKey = (t: number | string): string => new Date(typeof t === 'string' ? Date.parse(t) : t).toISOString().slice(0, 10);
const dayStart = (key: string) => Date.parse(`${key}T00:00:00Z`);
/** Every day key from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
	const out: string[] = [];
	for (let t = dayStart(from), end = dayStart(to); t <= end && out.length < 1000; t += DAY) out.push(dayKey(t));
	return out;
}

export interface DateRange {
	/** First day, `YYYY-MM-DD`, included. */
	from: string;
	/** Last day, `YYYY-MM-DD`, included. */
	to: string;
}

export type RangePreset = 'this-sprint' | 'last-sprint' | '7d' | '30d' | '90d' | 'custom';
export const RANGE_PRESETS: { id: RangePreset; label: string }[] = [
	{ id: 'this-sprint', label: 'This sprint' },
	{ id: 'last-sprint', label: 'Last sprint' },
	{ id: '7d', label: 'Last 7 days' },
	{ id: '30d', label: 'Last 30 days' },
	{ id: '90d', label: 'Last 90 days' },
	{ id: 'custom', label: 'Custom' }
];

const sprintEnd = (s: Pick<Sprint, 'startDate' | 'duration'>) => dayKey(dayStart(s.startDate) + (s.duration - 1) * DAY);
const sortedSprints = (sprints: Sprint[]) => [...sprints].sort((a, b) => a.startDate.localeCompare(b.startDate));

/** Turn a preset into days. Sprint presets fall back to the last 14 days when there is no such sprint. */
export function resolveRange(preset: RangePreset, sprints: Sprint[], now: number, custom?: Partial<DateRange>): DateRange {
	const today = dayKey(now);
	const back = (n: number): DateRange => ({ from: dayKey(now - (n - 1) * DAY), to: today });
	const ordered = sortedSprints(sprints);
	if (preset === 'this-sprint' || preset === 'last-sprint') {
		const active = ordered.find((s) => s.state === 'active') ?? ordered.find((s) => s.startDate <= today && sprintEnd(s) >= today);
		let pick: Sprint | undefined = active;
		if (preset === 'last-sprint') {
			const closed = ordered.filter((s) => s.state === 'closed' || sprintEnd(s) < today);
			pick = active ? [...ordered.slice(0, ordered.indexOf(active))].reverse()[0] : closed[closed.length - 1];
		}
		return pick ? { from: pick.startDate, to: sprintEnd(pick) } : back(14);
	}
	if (preset === '7d') return back(7);
	if (preset === '90d') return back(90);
	if (preset === 'custom' && custom?.from && custom?.to) return custom.from <= custom.to ? { from: custom.from, to: custom.to } : { from: custom.to, to: custom.from };
	return back(30);
}

/* ---------- filters ---------- */

export type FilterOp = '=' | '!=';
export interface FilterClause {
	op: FilterOp;
	values: string[];
}
/** Special values: assignee `@me` (current user) and `@none` (unassigned); sprint, priority and status `@none`. */
export const ME = '@me';
export const NONE = '@none';
export const FILTER_KEYS = ['sprint', 'type', 'assignee', 'status', 'priority', 'label'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type ReportFilters = Partial<Record<FilterKey, FilterClause>>;

function valuesOf(it: Item, key: FilterKey, me: string | null): string[] {
	switch (key) {
		case 'sprint':
			return [it.sprintId ?? NONE];
		case 'type':
			return [it.type ?? NONE];
		case 'status':
			return [it.statusId ?? NONE];
		case 'priority':
			return [it.priorityId ?? NONE];
		case 'label':
			return it.labels.length ? it.labels.map((l) => l.name) : [NONE];
		case 'assignee': {
			const ls = it.assignees.map((a) => a.login);
			if (!ls.length) return [NONE];
			return me && ls.includes(me) ? [...ls, ME] : ls;
		}
	}
}

/** Items matching every clause. `=` keeps items with any listed value; `!=` drops them. Empty clauses are ignored. */
export function filterItems(items: Item[], filters: ReportFilters, me: string | null): Item[] {
	const active = FILTER_KEYS.filter((k) => filters[k]?.values.length);
	if (!active.length) return items;
	return items.filter((it) =>
		active.every((k) => {
			const c = filters[k]!;
			const hit = valuesOf(it, k, me).some((v) => c.values.includes(v));
			return c.op === '=' ? hit : !hit;
		})
	);
}

/* ---------- per-item timeline ---------- */

export interface Segment {
	statusId: string | null;
	from: number;
	to: number;
}

export interface ItemFacts {
	id: string;
	created: number;
	/** First time the item entered an in-progress status. */
	started: number | null;
	/** Last time it entered a done status, when it is done now (else null). */
	resolved: number | null;
	/** Days from started to resolved. */
	cycleDays: number | null;
	segments: Segment[];
	/** Milliseconds spent in each status (status id, or `@none`). */
	inStatus: Record<string, number>;
}

export type CategoryOf = (statusId: string | null) => StatusCategory | null;
export const categoryLookup = (statuses: StatusOption[]): CategoryOf => {
	const m = new Map(statuses.map((s) => [s.id, s.category]));
	return (id) => (id ? (m.get(id) ?? null) : null);
};

/** Status name (as GitHub's timeline records it) to option id; unknown names keep the name. */
export function statusIdByName(statuses: StatusOption[]): (name: string | null) => string | null {
	const m = new Map(statuses.map((s) => [s.name.trim().toLowerCase(), s.id]));
	return (name) => (name == null || name === '' ? null : (m.get(name.trim().toLowerCase()) ?? name));
}

/**
 * Status segments, started, resolved, cycle time and time in each status for one item.
 * Without history the item sits in its current status since it was created. Close and reopen events
 * only count when the status did not record the move: a close sets "resolved", a reopen clears it.
 */
export function itemFacts(it: Item, h: ItemHistory | undefined, statuses: StatusOption[], now: number, wd?: WorkingDays): ItemFacts {
	const cat = categoryLookup(statuses);
	const idOf = statusIdByName(statuses);
	const created = Date.parse(h?.createdAt ?? it.createdAt ?? it.updatedAt);
	const moves = (h?.events ?? []).filter((e) => e.t === 'status').map((e) => ({ at: Date.parse(e.at), from: idOf(e.from), to: idOf(e.to) }));
	moves.sort((a, b) => a.at - b.at);
	const segments: Segment[] = [];
	let cur: string | null = moves.length ? moves[0]!.from : it.statusId;
	let since = created;
	for (const m of moves) {
		const at = Math.max(m.at, since);
		if (at > since) segments.push({ statusId: cur, from: since, to: at });
		cur = m.to;
		since = at;
	}
	// The live status wins over the last recorded one (a github.com edit may not be in the timeline yet).
	if (it.statusId && cur !== it.statusId) cur = it.statusId;
	segments.push({ statusId: cur, from: since, to: Math.max(now, since) });

	let started: number | null = null;
	let resolved: number | null = null;
	for (const s of segments) {
		const c = cat(s.statusId);
		if (c === 'inprogress' && started == null) started = s.from;
		if (c === 'done') resolved ??= s.from;
		else resolved = null;
	}
	const doneNow = cat(cur) === 'done' || (cur == null && it.state === 'CLOSED');
	if (!doneNow) resolved = null;
	else if (resolved == null || moves.length === 0) {
		// No status record of finishing: use the last close event, then GitHub's closedAt.
		const closes = (h?.events ?? []).filter((e) => e.t === 'closed').map((e) => Date.parse(e.at));
		const fallback = closes.length ? Math.max(...closes) : it.closedAt ? Date.parse(it.closedAt) : h?.closedAt ? Date.parse(h.closedAt) : null;
		resolved = fallback;
	}
	const inStatus: Record<string, number> = {};
	for (const s of segments) {
		const k = s.statusId ?? NONE;
		inStatus[k] = (inStatus[k] ?? 0) + (s.to - s.from);
	}
	// With working days set, cycle time counts working time only.
	const cycleDays = started != null && resolved != null && resolved >= started ? (wd ? workingDuration(wd, started, resolved) : (resolved - started) / DAY) : null;
	return { id: it.id, created, started, resolved, cycleDays, segments, inStatus };
}

export function factsFor(items: Item[], history: Map<string, ItemHistory>, statuses: StatusOption[], now: number, wd?: WorkingDays): Map<string, ItemFacts> {
	return new Map(items.map((it) => [it.id, itemFacts(it, history.get(it.id), statuses, now, wd)]));
}

const inRange = (t: number | null, r: DateRange) => t != null && t >= dayStart(r.from) && t < dayStart(r.to) + DAY;

/* ---------- summary ---------- */

export interface Summary {
	inScope: number;
	created: number;
	completed: number;
	/** Average days, completed-in-period items with a start; null when none. */
	avgCycleDays: number | null;
	openByCategory: Record<StatusCategory, number>;
}

export function summarize(items: Item[], facts: Map<string, ItemFacts>, statuses: StatusOption[], range: DateRange): Summary {
	const cat = categoryLookup(statuses);
	const openByCategory: Record<StatusCategory, number> = { todo: 0, inprogress: 0, done: 0 };
	let created = 0;
	let completed = 0;
	const cycles: number[] = [];
	for (const it of items) {
		const f = facts.get(it.id);
		const c = cat(it.statusId) ?? (it.state === 'CLOSED' ? 'done' : 'todo');
		openByCategory[c]++;
		if (!f) continue;
		if (inRange(f.created, range)) created++;
		if (inRange(f.resolved, range)) {
			completed++;
			if (f.cycleDays != null) cycles.push(f.cycleDays);
		}
	}
	return { inScope: items.length, created, completed, avgCycleDays: mean(cycles), openByCategory };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/* ---------- status breakdown and workload ---------- */

export interface StatusRow {
	statusId: string | null;
	name: string;
	category: StatusCategory | null;
	count: number;
	points: number;
}

export function statusBreakdown(items: Item[], statuses: StatusOption[]): StatusRow[] {
	const rows: StatusRow[] = statuses.map((s) => ({ statusId: s.id, name: s.name, category: s.category, count: 0, points: 0 }));
	const none: StatusRow = { statusId: null, name: 'No status', category: null, count: 0, points: 0 };
	const byId = new Map(rows.map((r) => [r.statusId, r]));
	for (const it of items) {
		const r = (it.statusId && byId.get(it.statusId)) || none;
		r.count++;
		r.points += it.points ?? 0;
	}
	return none.count ? [...rows, none] : rows;
}

export interface WorkloadRow {
	/** Login, or null for unassigned. */
	login: string | null;
	byStatus: Record<string, number>;
	total: number;
	points: number;
}

/** Items per status for each assignee (an item with two assignees counts for both), unassigned last. */
export function workload(items: Item[]): WorkloadRow[] {
	const m = new Map<string | null, WorkloadRow>();
	const row = (login: string | null) => {
		let r = m.get(login);
		if (!r) m.set(login, (r = { login, byStatus: {}, total: 0, points: 0 }));
		return r;
	};
	for (const it of items) {
		const who = it.assignees.length ? it.assignees.map((a) => a.login) : [null];
		for (const w of who) {
			const r = row(w);
			const k = it.statusId ?? NONE;
			r.byStatus[k] = (r.byStatus[k] ?? 0) + 1;
			r.total++;
			r.points += it.points ?? 0;
		}
	}
	return [...m.values()].sort((a, b) => (a.login == null ? 1 : b.login == null ? -1 : b.total - a.total || a.login.localeCompare(b.login)));
}

/* ---------- over time ---------- */

export interface CreatedResolvedPoint {
	day: string;
	created: number;
	resolved: number;
}

export function createdVsResolved(items: Item[], facts: Map<string, ItemFacts>, range: DateRange): CreatedResolvedPoint[] {
	const pts = new Map(daysBetween(range.from, range.to).map((d) => [d, { day: d, created: 0, resolved: 0 }]));
	for (const it of items) {
		const f = facts.get(it.id);
		if (!f) continue;
		const c = pts.get(dayKey(f.created));
		if (c) c.created++;
		if (f.resolved != null) {
			const p = pts.get(dayKey(f.resolved));
			if (p) p.resolved++;
		}
	}
	return [...pts.values()];
}

export interface FlowPoint {
	day: string;
	/** Items per status id (`@none` for no status) at the end of the day. */
	counts: Record<string, number>;
}

/** Cumulative flow: each item's status at the end of every day in the range, for items that existed by then. */
export function cumulativeFlow(items: Item[], facts: Map<string, ItemFacts>, range: DateRange): FlowPoint[] {
	const days = daysBetween(range.from, range.to);
	const out: FlowPoint[] = days.map((d) => ({ day: d, counts: {} }));
	for (const it of items) {
		const f = facts.get(it.id);
		if (!f) continue;
		let si = 0;
		for (let i = 0; i < days.length; i++) {
			const end = dayStart(days[i]!) + DAY - 1;
			if (end < f.created) continue;
			while (si < f.segments.length - 1 && f.segments[si]!.to <= end) si++;
			const k = f.segments[si]!.statusId ?? NONE;
			out[i]!.counts[k] = (out[i]!.counts[k] ?? 0) + 1;
		}
	}
	return out;
}

/* ---------- sprints ---------- */

export interface SprintRow {
	sprintId: string;
	title: string;
	state: Sprint['state'];
	from: string;
	to: string;
	committedCount: number;
	committedPoints: number;
	completedCount: number;
	completedPoints: number;
	avgCycleDays: number | null;
}

/** Velocity and cycle time per started sprint (future sprints left out), by the items' current Sprint value. */
export function sprintStats(items: Item[], facts: Map<string, ItemFacts>, statuses: StatusOption[], sprints: Sprint[]): SprintRow[] {
	const cat = categoryLookup(statuses);
	return sortedSprints(sprints)
		.filter((s) => s.state !== 'future')
		.map((s) => {
			const mine = items.filter((it) => it.sprintId === s.id);
			const done = mine.filter((it) => cat(it.statusId) === 'done' || (!it.statusId && it.state === 'CLOSED'));
			const cycles = done.map((it) => facts.get(it.id)?.cycleDays).filter((x): x is number => x != null);
			return {
				sprintId: s.id,
				title: s.title,
				state: s.state,
				from: s.startDate,
				to: sprintEnd(s),
				committedCount: mine.length,
				committedPoints: sum(mine.map((it) => it.points ?? 0)),
				completedCount: done.length,
				completedPoints: sum(done.map((it) => it.points ?? 0)),
				avgCycleDays: mean(cycles)
			};
		});
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export interface StatusTimeRow {
	statusId: string | null;
	name: string;
	/** Average days per item that spent any time in the status. */
	avgDays: number;
	items: number;
}

/** Average time in each status, over the items given (time in the item's last status counts up to `now`). */
export function avgTimeInStatus(items: Item[], facts: Map<string, ItemFacts>, statuses: StatusOption[]): StatusTimeRow[] {
	return statuses
		.map((s) => {
			const ts = items.map((it) => facts.get(it.id)?.inStatus[s.id] ?? 0).filter((t) => t > 0);
			return { statusId: s.id, name: s.name, avgDays: ts.length ? sum(ts) / ts.length / DAY : 0, items: ts.length };
		});
}

/** Days with one decimal, for tiles and CSV. */
export const days1 = (d: number | null | undefined): string => (d == null ? '' : (Math.round(d * 10) / 10).toString());
