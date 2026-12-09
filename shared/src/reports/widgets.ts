// Dashboards: one widget's numbers (table, chart input and CSV) from the space's items and history. Pure: pass `now`.
import type { DashboardWidget, Item, SpaceDetail } from '../domain';
import { compileQuery } from '../query';
import {
	avgTimeInStatus,
	createdVsResolved,
	cumulativeFlow,
	days1,
	factsFor,
	FILTER_KEYS,
	filterItems,
	NONE,
	resolveRange,
	sprintStats,
	statusBreakdown,
	summarize,
	workload,
	type DateRange,
	type FilterKey,
	type ReportFilters
} from './aggregate';
import { defaultBurndownSprint, sprintBurndown, type Burndown } from './burndown';
import type { ItemHistory } from './history';
import { workingDaysOf } from './workdays';

export type WidgetKind = DashboardWidget['kind'];
export type TwoDField = NonNullable<DashboardWidget['x']>;

export const WIDGET_KINDS: { kind: WidgetKind; label: string; description: string }[] = [
	{ kind: 'tile', label: 'Number tile', description: 'One number: items in scope, created, completed, cycle time or open by category.' },
	{ kind: 'burndown', label: 'Sprint burndown', description: 'Work left per working day against an ideal line.' },
	{ kind: 'status', label: 'Status now', description: 'Items and story points in each status.' },
	{ kind: 'workload', label: 'Workload by assignee', description: 'Items per status for each person.' },
	{ kind: 'created-resolved', label: 'Created and resolved', description: 'Items created and finished each day.' },
	{ kind: 'flow', label: 'Cumulative flow', description: 'Items in each status at the end of every day.' },
	{ kind: 'velocity', label: 'Velocity per sprint', description: 'Story points finished in each sprint.' },
	{ kind: 'cycle', label: 'Cycle time per sprint', description: 'Average days from in progress to done.' },
	{ kind: 'time-in-status', label: 'Time in each status', description: 'Average days per item in each status.' },
	{ kind: 'filter-results', label: 'Filter results', description: 'The items a saved filter or query finds.' },
	{ kind: 'two-d', label: 'Two-dimensional table', description: 'Counts of items by any two fields, like assignee by status.' }
];

export const TILE_LABELS: Record<NonNullable<DashboardWidget['tile']>, string> = {
	scope: 'Items in scope',
	created: 'Created in period',
	completed: 'Completed in period',
	cycle: 'Average cycle time',
	open: 'Now by category'
};

export const TWO_D_FIELDS: { id: TwoDField; label: string }[] = [
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'status', label: 'Status' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'type', label: 'Work type' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'label', label: 'Label' }
];

export const kindLabel = (k: WidgetKind): string => WIDGET_KINDS.find((x) => x.kind === k)?.label ?? k;

/** A new widget with sensible defaults for its kind. */
export function newWidget(kind: WidgetKind, id: string): DashboardWidget {
	const wide = kind === 'burndown' || kind === 'flow' || kind === 'created-resolved' || kind === 'two-d' || kind === 'filter-results';
	return {
		id,
		kind,
		w: kind === 'tile' ? 1 : wide ? 2 : 1,
		...(kind === 'tile' ? { tile: 'scope' as const } : {}),
		...(kind === 'two-d' ? { x: 'assignee' as const, y: 'status' as const } : {}),
		...(kind === 'created-resolved' || kind === 'flow' || kind === 'tile' ? { range: '30d' as const } : {})
	};
}

/** Only the known filter keys, with at least one value each. */
export function widgetFilters(w: Pick<DashboardWidget, 'filters'>): ReportFilters {
	const out: ReportFilters = {};
	for (const [k, c] of Object.entries(w.filters ?? {})) if ((FILTER_KEYS as readonly string[]).includes(k) && c.values.length) out[k as FilterKey] = c;
	return out;
}

/* ---------- two-dimensional table ---------- */

export interface TwoDTable {
	rows: { key: string; label: string }[];
	cols: { key: string; label: string }[];
	/** counts[row][col] */
	counts: Record<string, Record<string, number>>;
	rowTotals: Record<string, number>;
	colTotals: Record<string, number>;
	total: number;
}

type Space = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;

/** An item's values for a field (several for assignees and labels; `@none` when empty). */
export function fieldValues(it: Item, f: TwoDField): string[] {
	switch (f) {
		case 'assignee':
			return it.assignees.length ? it.assignees.map((a) => a.login) : [NONE];
		case 'label':
			return it.labels.length ? it.labels.map((l) => l.name) : [NONE];
		case 'status':
			return [it.statusId ?? NONE];
		case 'priority':
			return [it.priorityId ?? NONE];
		case 'type':
			return [it.type ?? NONE];
		case 'sprint':
			return [it.sprintId ?? NONE];
	}
}

const NONE_LABEL: Record<TwoDField, string> = { assignee: 'Unassigned', label: 'No label', status: 'No status', priority: 'No priority', type: 'No type', sprint: 'No sprint' };

export function valueLabel(f: TwoDField, v: string, space: Space): string {
	if (v === NONE) return NONE_LABEL[f];
	if (f === 'status') return space.statuses.find((s) => s.id === v)?.name ?? v;
	if (f === 'priority') return space.priorities.find((p) => p.id === v)?.name ?? v;
	if (f === 'sprint') return space.sprints.find((s) => s.id === v)?.title ?? v;
	return v;
}

/** The order a field's values follow: the space's order for status, priority and sprint, else by name; "none" last. */
function orderOf(f: TwoDField, space: Space): (a: string, b: string) => number {
	const ids = f === 'status' ? space.statuses.map((s) => s.id) : f === 'priority' ? space.priorities.map((p) => p.id) : f === 'sprint' ? [...space.sprints].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((s) => s.id) : null;
	return (a, b) => {
		if (a === NONE) return b === NONE ? 0 : 1;
		if (b === NONE) return -1;
		if (ids) return (ids.indexOf(a) + 1 || 1e9) - (ids.indexOf(b) + 1 || 1e9) || a.localeCompare(b);
		return a.localeCompare(b);
	};
}

/** Count items by two fields. An item with two assignees (or labels) counts once in each. */
export function twoD(items: Item[], x: TwoDField, y: TwoDField, space: Space): TwoDTable {
	const counts: Record<string, Record<string, number>> = {};
	const rowTotals: Record<string, number> = {};
	const colTotals: Record<string, number> = {};
	const rowSet = new Set<string>();
	const colSet = new Set<string>();
	for (const it of items) {
		const rs = fieldValues(it, x);
		const cs = fieldValues(it, y);
		for (const r of rs) {
			rowSet.add(r);
			rowTotals[r] = (rowTotals[r] ?? 0) + 1;
			for (const c of cs) {
				colSet.add(c);
				(counts[r] ??= {})[c] = (counts[r]![c] ?? 0) + 1;
			}
		}
		for (const c of cs) colTotals[c] = (colTotals[c] ?? 0) + 1;
	}
	const rows = [...rowSet].sort(orderOf(x, space)).map((k) => ({ key: k, label: valueLabel(x, k, space) }));
	const cols = [...colSet].sort(orderOf(y, space)).map((k) => ({ key: k, label: valueLabel(y, k, space) }));
	return { rows, cols, counts, rowTotals, colTotals, total: items.length };
}

/* ---------- one widget's view ---------- */

export interface WidgetInput {
	items: Item[];
	history: Map<string, ItemHistory>;
	space: SpaceDetail;
	me: string | null;
	now: number;
}

export type WidgetChart =
	| { type: 'tile'; value: string; detail?: string }
	| { type: 'bars'; unit?: string; digits?: number; series: { key: string; name: string }[]; rows: { label: string; values: Record<string, number> }[] }
	| { type: 'time'; mode: 'line' | 'area'; days: string[]; series: { key: string; name: string; values: number[] }[] }
	| { type: 'burndown'; data: Burndown }
	| { type: 'list'; items: { id: string; key: string; number: number; title: string; status: string }[]; more: number }
	| { type: 'matrix'; table: TwoDTable }
	| { type: 'error'; message: string };

export interface WidgetView {
	title: string;
	/** Range shown under the title, when the widget uses one. */
	range: DateRange | null;
	columns: string[];
	rows: (string | number)[][];
	chart: WidgetChart;
	empty: boolean;
}

const statusSeries = (space: SpaceDetail, items: Item[]) => [
	...space.statuses.map((s) => ({ key: s.id, name: s.name })),
	...(items.some((i) => !i.statusId) ? [{ key: NONE, name: 'No status' }] : [])
];

export function widgetTitle(w: DashboardWidget): string {
	if (w.title?.trim()) return w.title.trim();
	if (w.kind === 'tile') return TILE_LABELS[w.tile ?? 'scope'];
	if (w.kind === 'filter-results' && w.filterName) return w.filterName;
	if (w.kind === 'two-d') return `${TWO_D_FIELDS.find((f) => f.id === (w.x ?? 'assignee'))?.label} by ${TWO_D_FIELDS.find((f) => f.id === (w.y ?? 'status'))?.label.toLowerCase()}`;
	return kindLabel(w.kind);
}

/** Rows a filter-results widget lists before "and N more". */
export const LIST_LIMIT = 20;

export function widgetView(w: DashboardWidget, x: WidgetInput): WidgetView {
	const { space, now, me } = x;
	const title = widgetTitle(w);
	const scoped = filterItems(x.items, widgetFilters(w), me);
	const wd = space.config.workingDays;
	const range = resolveRange(w.range ?? '30d', space.sprints, now);
	const facts = () => factsFor(scoped, x.history, space.statuses, now, wd);
	const nameOf = (login: string | null) => (login == null ? 'Unassigned' : login);
	switch (w.kind) {
		case 'tile': {
			const s = summarize(scoped, facts(), space.statuses, range);
			const which = w.tile ?? 'scope';
			const value =
				which === 'scope' ? String(s.inScope) : which === 'created' ? String(s.created) : which === 'completed' ? String(s.completed) : which === 'cycle' ? (s.avgCycleDays == null ? 'None' : `${days1(s.avgCycleDays)} d`) : String(s.openByCategory.todo + s.openByCategory.inprogress);
			const detail = which === 'open' ? `To do ${s.openByCategory.todo} · In progress ${s.openByCategory.inprogress} · Done ${s.openByCategory.done}` : undefined;
			return { title, range: which === 'scope' || which === 'open' ? null : range, columns: ['Measure', 'Value'], rows: [[TILE_LABELS[which], value], ...(detail ? [['Detail', detail]] : [])], chart: { type: 'tile', value, detail }, empty: false };
		}
		case 'status': {
			const rows = statusBreakdown(scoped, space.statuses);
			return { title, range: null, columns: ['Status', 'Items', 'Story points'], rows: rows.map((r) => [r.name, r.count, r.points]), chart: { type: 'bars', series: [{ key: 'n', name: 'Items' }], rows: rows.map((r) => ({ label: r.name, values: { n: r.count } })) }, empty: !scoped.length };
		}
		case 'workload': {
			const rows = workload(scoped);
			const series = statusSeries(space, scoped);
			return {
				title,
				range: null,
				columns: ['Assignee', ...series.map((s) => s.name), 'Total'],
				rows: rows.map((r) => [nameOf(r.login), ...series.map((s) => r.byStatus[s.key] ?? 0), r.total]),
				chart: { type: 'bars', series, rows: rows.map((r) => ({ label: nameOf(r.login), values: r.byStatus })) },
				empty: !scoped.length
			};
		}
		case 'created-resolved': {
			const pts = createdVsResolved(scoped, facts(), range);
			return {
				title,
				range,
				columns: ['Day', 'Created', 'Resolved'],
				rows: pts.map((p) => [p.day, p.created, p.resolved]),
				chart: { type: 'time', mode: 'line', days: pts.map((p) => p.day), series: [{ key: 'c', name: 'Created', values: pts.map((p) => p.created) }, { key: 'r', name: 'Resolved', values: pts.map((p) => p.resolved) }] },
				empty: false
			};
		}
		case 'flow': {
			const pts = cumulativeFlow(scoped, facts(), range);
			const series = statusSeries(space, scoped);
			return {
				title,
				range,
				columns: ['Day', ...series.map((s) => s.name)],
				rows: pts.map((p) => [p.day, ...series.map((s) => p.counts[s.key] ?? 0)]),
				chart: { type: 'time', mode: 'area', days: pts.map((p) => p.day), series: series.map((s) => ({ ...s, values: pts.map((p) => p.counts[s.key] ?? 0) })) },
				empty: false
			};
		}
		case 'velocity':
		case 'cycle': {
			const rows = sprintStats(scoped, facts(), space.statuses, space.sprints);
			if (w.kind === 'velocity')
				return {
					title,
					range: null,
					columns: ['Sprint', 'Committed points', 'Completed points', 'Committed items', 'Completed items'],
					rows: rows.map((r) => [r.title, r.committedPoints, r.completedPoints, r.committedCount, r.completedCount]),
					chart: { type: 'bars', unit: ' pts', series: [{ key: 'done', name: 'Completed' }, { key: 'left', name: 'Not completed' }], rows: rows.map((r) => ({ label: r.title, values: { done: r.completedPoints, left: r.committedPoints - r.completedPoints } })) },
					empty: !rows.length
				};
			return {
				title,
				range: null,
				columns: ['Sprint', 'Average cycle time (days)', 'Completed items'],
				rows: rows.map((r) => [r.title, days1(r.avgCycleDays) || 'None', r.completedCount]),
				chart: { type: 'bars', unit: ' d', digits: 1, series: [{ key: 'c', name: 'Cycle time' }], rows: rows.map((r) => ({ label: r.title, values: { c: r.avgCycleDays ?? 0 } })) },
				empty: !rows.length
			};
		}
		case 'time-in-status': {
			const rows = avgTimeInStatus(scoped, facts(), space.statuses);
			return {
				title,
				range: null,
				columns: ['Status', 'Average days', 'Items'],
				rows: rows.map((r) => [r.name, days1(r.avgDays), r.items]),
				chart: { type: 'bars', unit: ' d', digits: 1, series: [{ key: 'd', name: 'Days' }], rows: rows.map((r) => ({ label: r.name, values: { d: r.avgDays } })) },
				empty: !scoped.length
			};
		}
		case 'burndown': {
			const sprint = space.sprints.find((s) => s.id === w.sprintId) ?? defaultBurndownSprint(space.sprints, now);
			const noSprint = { ...w.filters };
			delete noSprint.sprint;
			const pool = filterItems(x.items, widgetFilters({ filters: noSprint }), me);
			if (!sprint) return { title, range: null, columns: ['Day'], rows: [], chart: { type: 'error', message: 'No started sprint yet.' }, empty: true };
			const unit = space.config.boards[0]?.estimation === 'points' ? 'points' : 'count';
			const data = sprintBurndown(sprint, pool, factsFor(pool, x.history, space.statuses, now, wd), workingDaysOf(space.config), now, unit);
			return {
				title: w.title?.trim() || `Burndown: ${sprint.title}`,
				range: { from: sprint.startDate, to: data.points[data.points.length - 1]?.day ?? sprint.startDate },
				columns: ['Day', unit === 'points' ? 'Remaining points' : 'Remaining items', 'Ideal', 'Added', 'Done'],
				rows: data.points.map((p) => [p.day, p.remaining ?? '', p.ideal, p.added, p.done]),
				chart: { type: 'burndown', data },
				empty: false
			};
		}
		case 'filter-results': {
			const q = (w.query ?? '').trim();
			if (!q) return { title, range: null, columns: ['Key', 'Title', 'Status'], rows: [], chart: { type: 'error', message: 'Pick a saved filter or type a query.' }, empty: true };
			const c = compileQuery(q, { space, me: me ?? undefined, now: new Date(now), itemsById: new Map(x.items.map((i) => [i.id, i])) });
			if (!c.ok) return { title, range: null, columns: ['Key', 'Title', 'Status'], rows: [], chart: { type: 'error', message: `The query has an error: ${c.error.message}` }, empty: true };
			let found = scoped.filter(c.filter);
			if (c.compare) found = [...found].sort(c.compare);
			const status = (it: Item) => space.statuses.find((s) => s.id === it.statusId)?.name ?? '';
			return {
				title,
				range: null,
				columns: ['Key', 'Title', 'Status', 'Assignees'],
				rows: found.map((it) => [it.key, it.title, status(it), it.assignees.map((a) => a.login).join(' ')]),
				chart: { type: 'list', items: found.slice(0, LIST_LIMIT).map((it) => ({ id: it.id, key: it.key, number: it.number, title: it.title, status: status(it) })), more: Math.max(0, found.length - LIST_LIMIT) },
				empty: !found.length
			};
		}
		case 'two-d': {
			const t = twoD(scoped, w.x ?? 'assignee', w.y ?? 'status', space);
			const xl = TWO_D_FIELDS.find((f) => f.id === (w.x ?? 'assignee'))!.label;
			return {
				title,
				range: null,
				columns: [xl, ...t.cols.map((c) => c.label), 'Total'],
				rows: [...t.rows.map((r) => [r.label, ...t.cols.map((c) => t.counts[r.key]?.[c.key] ?? 0), t.rowTotals[r.key] ?? 0]), ['Total', ...t.cols.map((c) => t.colTotals[c.key] ?? 0), t.total]],
				chart: { type: 'matrix', table: t },
				empty: !scoped.length
			};
		}
	}
}

/** Move a widget one place up (-1) or down (+1). */
export function moveWidget<T>(list: T[], index: number, by: -1 | 1): T[] {
	const to = index + by;
	if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
	const next = [...list];
	const [w] = next.splice(index, 1);
	next.splice(to, 0, w!);
	return next;
}

/** File-name-safe slug for exports. */
export const slug = (s: string): string =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 40) || 'widget';
