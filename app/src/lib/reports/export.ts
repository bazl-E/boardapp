// Reports export: CSV files and a ZIP of all of them, built in the browser (nothing is sent anywhere).
import type { Item, SpaceDetail } from '@boardapp/shared';
import type { DateRange, FlowPoint, ItemFacts, SprintRow, StatusRow, WorkloadRow } from '@boardapp/shared/reports/aggregate';
import { exportName, flowCsv, itemsCsv, sprintCsv, statusCsv, toCsv, workloadCsv } from '@boardapp/shared/reports/csv';
import { burndownCsv, type Burndown } from '@boardapp/shared/reports/burndown';
import { slug } from '@boardapp/shared/reports/widgets';
import { strToU8, zipSync } from 'fflate';

/** One widget's CSV file name inside a dashboard export. */
export function widgetFileName(key: string, dashboard: string, index: number, title: string): string {
	return `${key}-${slug(dashboard)}-${String(index + 1).padStart(2, '0')}-${slug(title)}.csv`;
}

/** Every widget of a dashboard as CSV files in one ZIP (the same table each widget shows). */
export function dashboardZip(key: string, dashboard: string, views: { title: string; columns: string[]; rows: (string | number)[][] }[]): { name: string; bytes: Uint8Array } {
	const files: Record<string, Uint8Array> = {};
	views.forEach((v, i) => (files[widgetFileName(key, dashboard, i, v.title)] = strToU8('﻿' + toCsv([v.columns, ...v.rows]))));
	return { name: `${key}-${slug(dashboard)}-dashboard.zip`, bytes: zipSync(files, { level: 6 }) };
}

export interface ExportInput {
	key: string;
	range: DateRange;
	space: SpaceDetail;
	items: Item[];
	facts: Map<string, ItemFacts>;
	status: StatusRow[];
	workload: WorkloadRow[];
	sprints: SprintRow[];
	flow: FlowPoint[];
	/** The sprint burndown, when there is a started sprint. */
	burndown?: Burndown | null;
}

export type ExportKind = 'items' | 'status' | 'assignees' | 'sprints' | 'flow' | 'burndown';

export const EXPORTS: { kind: ExportKind; label: string }[] = [
	{ kind: 'items', label: 'Items in scope (CSV)' },
	{ kind: 'status', label: 'Status counts (CSV)' },
	{ kind: 'assignees', label: 'Assignee by status (CSV)' },
	{ kind: 'sprints', label: 'Velocity per sprint (CSV)' },
	{ kind: 'flow', label: 'Daily cumulative flow (CSV)' },
	{ kind: 'burndown', label: 'Sprint burndown (CSV)' }
];

const WHAT: Record<ExportKind, string> = { items: 'items', status: 'status-counts', assignees: 'assignee-by-status', sprints: 'sprint-velocity', flow: 'cumulative-flow', burndown: 'sprint-burndown' };

export function buildCsv(kind: ExportKind, x: ExportInput): { name: string; text: string } {
	const ctx = { statuses: x.space.statuses, priorities: x.space.priorities, sprints: x.space.sprints };
	const text =
		kind === 'items'
			? itemsCsv(x.items, x.facts, ctx)
			: kind === 'status'
				? statusCsv(x.status)
				: kind === 'assignees'
					? workloadCsv(x.workload, x.space.statuses)
					: kind === 'sprints'
						? sprintCsv(x.sprints)
						: kind === 'burndown'
							? toCsv(x.burndown ? burndownCsv(x.burndown) : [['No started sprint']])
							: flowCsv(x.flow, x.space.statuses);
	return { name: exportName(x.key, WHAT[kind], x.range, 'csv'), text };
}

/** Every CSV in one ZIP. A byte order mark keeps spreadsheet apps reading the files as UTF-8. */
export function buildZip(x: ExportInput): { name: string; bytes: Uint8Array } {
	const files: Record<string, Uint8Array> = {};
	for (const e of EXPORTS) {
		if (e.kind === 'burndown' && !x.burndown) continue;
		const f = buildCsv(e.kind, x);
		files[f.name] = strToU8('﻿' + f.text);
	}
	return { name: exportName(x.key, 'report', x.range, 'zip'), bytes: zipSync(files, { level: 6 }) };
}

export function download(name: string, data: string | Uint8Array, type: string): void {
	const part: BlobPart = typeof data === 'string' ? '﻿' + data : (data as Uint8Array<ArrayBuffer>);
	const url = URL.createObjectURL(new Blob([part], { type }));
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
