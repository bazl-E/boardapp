// Reports: CSV builders. Cells are escaped for commas, quotes and newlines, and text starting with
// = + - @ (or a tab or carriage return) gets a leading quote so spreadsheets do not run it as a formula.
import type { Item, Sprint, StatusOption } from '../domain';
import { days1, NONE, type DateRange, type FlowPoint, type ItemFacts, type SprintRow, type StatusRow, type WorkloadRow } from './aggregate';

export type Cell = string | number | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(v: Cell): string {
	if (v == null) return '';
	let s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v);
	if (typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`;
	return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows to CSV text (CRLF line ends, as RFC 4180 and spreadsheets expect). */
export const toCsv = (rows: Cell[][]): string => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const iso = (t: number | null | undefined) => (t == null ? '' : new Date(t).toISOString().slice(0, 10));

export interface CsvContext {
	statuses: StatusOption[];
	priorities: { id: string; name: string }[];
	sprints: Sprint[];
}

const nameIn = (list: { id: string; name?: string; title?: string }[], id: string | null) => {
	if (!id) return '';
	const x = list.find((o) => o.id === id);
	return x ? (x.name ?? x.title ?? id) : id;
};

/** Items in scope: one row per item, with a "Days in <status>" column per status. */
export function itemsCsv(items: Item[], facts: Map<string, ItemFacts>, ctx: CsvContext): string {
	const head = ['Key', 'Title', 'Type', 'Status', 'Assignees', 'Reporter', 'Priority', 'Sprint', 'Story points', 'Labels', 'Created', 'Started', 'Resolved', 'Cycle time (days)', ...ctx.statuses.map((s) => `Days in ${s.name}`)];
	const rows: Cell[][] = [head];
	for (const it of items) {
		const f = facts.get(it.id);
		rows.push([
			it.key,
			it.title,
			it.type ?? '',
			nameIn(ctx.statuses, it.statusId),
			it.assignees.map((a) => a.login).join('; '),
			it.author?.login ?? '',
			nameIn(ctx.priorities, it.priorityId),
			nameIn(ctx.sprints, it.sprintId),
			it.points,
			it.labels.map((l) => l.name).join('; '),
			iso(f?.created),
			iso(f?.started),
			iso(f?.resolved),
			days1(f?.cycleDays),
			...ctx.statuses.map((s) => days1((f?.inStatus[s.id] ?? 0) / 86_400_000))
		]);
	}
	return toCsv(rows);
}

export const statusCsv = (rows: StatusRow[]): string => toCsv([['Status', 'Category', 'Items', 'Story points'], ...rows.map((r) => [r.name, r.category ?? '', r.count, r.points])]);

export function workloadCsv(rows: WorkloadRow[], statuses: StatusOption[]): string {
	const cols = [...statuses.map((s) => s.id), NONE];
	const hasNone = rows.some((r) => r.byStatus[NONE]);
	const use = hasNone ? cols : cols.slice(0, -1);
	return toCsv([
		['Assignee', ...use.map((id) => (id === NONE ? 'No status' : statuses.find((s) => s.id === id)!.name)), 'Total', 'Story points'],
		...rows.map((r) => [r.login ?? 'Unassigned', ...use.map((id) => r.byStatus[id] ?? 0), r.total, r.points])
	]);
}

export const sprintCsv = (rows: SprintRow[]): string =>
	toCsv([
		['Sprint', 'State', 'Start', 'End', 'Committed items', 'Committed points', 'Completed items', 'Completed points', 'Average cycle time (days)'],
		...rows.map((r) => [r.title, r.state, r.from, r.to, r.committedCount, r.committedPoints, r.completedCount, r.completedPoints, days1(r.avgCycleDays)])
	]);

export function flowCsv(points: FlowPoint[], statuses: StatusOption[]): string {
	return toCsv([['Day', ...statuses.map((s) => s.name)], ...points.map((p) => [p.day, ...statuses.map((s) => p.counts[s.id] ?? 0)])]);
}

/** File name: `<KEY>-<what>-<from>-to-<to>.<ext>`, safe characters only. */
export function exportName(key: string, what: string, range: DateRange, ext: string): string {
	const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-');
	return `${safe(key)}-${safe(what)}-${range.from}-to-${range.to}.${ext}`;
}
