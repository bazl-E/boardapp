// Print and export one work item (row 66): Markdown, CSV and JSON. No Excel, Word or XML.
import type { ItemDetail } from '@boardapp/shared';
import { stripWebLinks } from './webLinks';

/** Names the export needs from the space (option ids to names). */
export interface ExportNames {
	status: (id: string | null) => string;
	priority: (id: string | null) => string;
	sprint: (id: string | null) => string;
}

type Detail = Pick<
	ItemDetail,
	'key' | 'title' | 'type' | 'statusId' | 'priorityId' | 'sprintId' | 'points' | 'dueDate' | 'assignees' | 'labels' | 'milestone' | 'parent' | 'author' | 'createdAt' | 'updatedAt' | 'url' | 'body' | 'children' | 'state'
>;

/** The fields every format shares, in column order. */
export function exportFields(d: Detail, n: ExportNames): [string, string][] {
	return [
		['Key', d.key],
		['Summary', d.title],
		['Work type', d.type ?? ''],
		['Status', n.status(d.statusId)],
		['Priority', n.priority(d.priorityId)],
		['Assignees', d.assignees.map((a) => a.login).join(', ')],
		['Reporter', d.author?.login ?? ''],
		['Labels', d.labels.map((l) => l.name).join(', ')],
		['Sprint', n.sprint(d.sprintId)],
		['Story points', d.points === null ? '' : String(d.points)],
		['Due date', d.dueDate ?? ''],
		['Fix versions', d.milestone ?? ''],
		['Parent', d.parent?.key ?? ''],
		['Created', d.createdAt],
		['Updated', d.updatedAt],
		['GitHub', d.url]
	];
}

/** A Markdown page: title, a field table and the description (without the hidden links block). */
export function itemMarkdown(d: Detail, n: ExportNames): string {
	const cell = (v: string) => v.replace(/\|/g, '\\|').replace(/\n/g, ' ');
	const rows = exportFields(d, n).filter(([k]) => k !== 'Summary' && k !== 'Key');
	const body = stripWebLinks(d.body).trim();
	const kids = d.children.map((c) => `- ${c.key} ${c.title}${c.state === 'CLOSED' ? ' (done)' : ''}`);
	return [
		`# ${d.key}: ${d.title}`,
		'',
		'| Field | Value |',
		'|---|---|',
		...rows.map(([k, v]) => `| ${k} | ${cell(v) || '-'} |`),
		'',
		'## Description',
		'',
		body || '_No description_',
		...(kids.length ? ['', '## Child work items', '', ...kids] : []),
		''
	].join('\n');
}

/** A CSV cell: quoted when needed; a leading = + - @ is defused so spreadsheets do not run it as a formula. */
export function csvCell(v: string): string {
	const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header row plus one row for the item (CRLF, as spreadsheets expect). */
export function itemCsv(d: Detail, n: ExportNames): string {
	const f = exportFields(d, n);
	return `${f.map(([k]) => csvCell(k)).join(',')}\r\n${f.map(([, v]) => csvCell(v)).join(',')}\r\n`;
}

/** The item as JSON: the shared fields by name plus the description. */
export function itemJson(d: Detail, n: ExportNames): string {
	const o: Record<string, string> = {};
	for (const [k, v] of exportFields(d, n)) o[k] = v;
	return JSON.stringify({ ...o, Description: stripWebLinks(d.body).trim(), Children: d.children.map((c) => c.key) }, null, 2);
}

export type ExportFormat = 'md' | 'csv' | 'json';
export const EXPORT_TYPES: Record<ExportFormat, string> = { md: 'text/markdown', csv: 'text/csv', json: 'application/json' };

export function exportText(fmt: ExportFormat, d: Detail, n: ExportNames): string {
	return fmt === 'md' ? itemMarkdown(d, n) : fmt === 'csv' ? itemCsv(d, n) : itemJson(d, n);
}
