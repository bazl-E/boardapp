// Import work items from a CSV export of another tracker (the user's own data). Everything runs in the browser
// and goes only to our API, which creates GitHub issues. Pure helpers here; the screen is settings/import.

export type Target = 'summary' | 'description' | 'type' | 'status' | 'priority' | 'labels' | 'assignee' | 'points' | 'parent' | 'key';
export const TARGETS: { id: Target; label: string; required?: boolean }[] = [
	{ id: 'summary', label: 'Summary (title)', required: true },
	{ id: 'key', label: 'Issue key (for parents and resuming)' },
	{ id: 'description', label: 'Description' },
	{ id: 'type', label: 'Work type' },
	{ id: 'status', label: 'Status' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'labels', label: 'Labels' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'points', label: 'Story points' },
	{ id: 'parent', label: 'Parent key' }
];

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	const s = text.replace(/^﻿/, '');
	for (let i = 0; i < s.length; i++) {
		const ch = s[i]!;
		if (quoted) {
			if (ch === '"' && s[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (ch === '"') quoted = false;
			else cell += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ',') {
			row.push(cell);
			cell = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && s[i + 1] === '\n') i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else cell += ch;
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const GUESS: Record<Target, RegExp> = {
	summary: /^(summary|title)$/i,
	key: /^(issue key|key)$/i,
	description: /^description$/i,
	type: /^(issue type|type|work type)$/i,
	status: /^status$/i,
	priority: /^priority$/i,
	labels: /^labels?$/i,
	assignee: /^assignee$/i,
	points: /story points|story point estimate|^points$/i,
	parent: /^(parent|parent key|parent id|epic link)$/i
};

/** Column index per target from the header row (labels may repeat: every "Labels" column is used). */
export type Mapping = Partial<Record<Target, number[]>>;
export function guessMapping(headers: string[]): Mapping {
	const m: Mapping = {};
	headers.forEach((h, i) => {
		for (const t of Object.keys(GUESS) as Target[]) {
			if (GUESS[t].test(h.trim())) {
				if (t === 'labels') (m.labels ??= []).push(i);
				else if (!m[t]) m[t] = [i];
				break;
			}
		}
	});
	return m;
}

export interface ImportRow {
	line: number;
	key: string | null;
	title: string;
	body: string;
	type: string | null;
	statusId: string | null;
	priorityId: string | null;
	labels: string[];
	assignees: string[];
	points: number | null;
	parentKey: string | null;
	problems: string[];
}

export interface BuildCtx {
	statuses: { id: string; name: string }[];
	priorities: { id: string; name: string }[];
	types: string[];
	/** Assignee value in the file -> GitHub login ('' = leave unassigned). */
	users: Record<string, string>;
}

const norm = (s: string) => s.trim().toLowerCase();

export function buildRows(rows: string[][], m: Mapping, ctx: BuildCtx): ImportRow[] {
	const get = (r: string[], t: Target) => (m[t]?.[0] !== undefined ? (r[m[t]![0]!] ?? '').trim() : '');
	const out = rows.slice(1).map((r, i): ImportRow => {
		const problems: string[] = [];
		const title = get(r, 'summary').slice(0, 256);
		if (!title) problems.push('No summary');
		const st = get(r, 'status');
		const statusId = st ? (ctx.statuses.find((x) => norm(x.name) === norm(st))?.id ?? null) : null;
		if (st && !statusId) problems.push(`Status "${st}" is not in this space (left empty)`);
		const pr = get(r, 'priority');
		const priorityId = pr ? (ctx.priorities.find((x) => norm(x.name) === norm(pr))?.id ?? null) : null;
		if (pr && !priorityId) problems.push(`Priority "${pr}" is not in this space (left empty)`);
		const ty = get(r, 'type');
		const type = ty ? (ctx.types.find((x) => norm(x) === norm(ty)) ?? null) : null;
		if (ty && !type) problems.push(`Work type "${ty}" is not in this space (left empty)`);
		const pts = get(r, 'points');
		const points = pts && Number.isFinite(Number(pts)) ? Number(pts) : null;
		const who = get(r, 'assignee');
		const login = who ? (ctx.users[who] ?? '') : '';
		const labels = (m.labels ?? [])
			.flatMap((ix) => (r[ix] ?? '').split(/[\s,]+/))
			.map((l) => l.trim())
			.filter(Boolean);
		return {
			line: i + 2,
			key: get(r, 'key') || null,
			title,
			body: get(r, 'description'),
			type,
			statusId,
			priorityId,
			labels: [...new Set(labels)],
			assignees: login ? [login] : [],
			points,
			parentKey: get(r, 'parent') || null,
			problems
		};
	});
	return orderParentsFirst(out);
}

/** Parents before their children, so a child can point at its parent's new issue. */
export function orderParentsFirst(rows: ImportRow[]): ImportRow[] {
	const byKey = new Map(rows.filter((r) => r.key).map((r) => [r.key!, r]));
	const depth = (r: ImportRow, seen = new Set<string>()): number => {
		if (!r.parentKey || !byKey.has(r.parentKey) || seen.has(r.parentKey)) return 0;
		seen.add(r.parentKey);
		return 1 + depth(byKey.get(r.parentKey)!, seen);
	};
	return rows.map((r, i) => ({ r, d: depth(r), i })).sort((a, b) => a.d - b.d || a.i - b.i).map((x) => x.r);
}

/** Distinct assignee values in the file, for the login mapping table. */
export function assigneeValues(rows: string[][], m: Mapping): string[] {
	const ix = m.assignee?.[0];
	if (ix === undefined) return [];
	return [...new Set(rows.slice(1).map((r) => (r[ix] ?? '').trim()).filter(Boolean))].sort();
}

/* ---------- resumable log (per browser) ---------- */

export interface ImportLog {
	/** Row id (issue key, else line number) -> created item, or the request id of an attempt in flight. */
	done: Record<string, { id: string; key: string }>;
	pending: Record<string, string>;
}
export const rowId = (r: ImportRow) => r.key ?? `line-${r.line}`;
export const emptyLog = (): ImportLog => ({ done: {}, pending: {} });
