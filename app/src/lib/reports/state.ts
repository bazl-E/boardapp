// Reports filters in the URL: `range=30d` (or `from` and `to` with `range=custom`) and one param per picked value,
// `assignee=@me&assignee=riya-k`, or `not-assignee=...` for "is not".
import { FILTER_KEYS, RANGE_PRESETS, type FilterKey, type RangePreset, type ReportFilters } from '@boardapp/shared/reports/aggregate';

export interface ReportState {
	range: RangePreset;
	from?: string;
	to?: string;
	filters: ReportFilters;
}

export const DEFAULT_RANGE: RangePreset = '30d';

export function decodeState(sp: Pick<URLSearchParams, 'get' | 'getAll'>): ReportState {
	const r = sp.get('range') as RangePreset | null;
	const range = RANGE_PRESETS.some((p) => p.id === r) ? r! : DEFAULT_RANGE;
	const filters: ReportFilters = {};
	for (const k of FILTER_KEYS) {
		const is = sp.getAll(k).filter(Boolean);
		const not = sp.getAll(`not-${k}`).filter(Boolean);
		if (is.length) filters[k] = { op: '=', values: is };
		else if (not.length) filters[k] = { op: '!=', values: not };
	}
	const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
	return { range, from: date(sp.get('from')), to: date(sp.get('to')), filters };
}

/** The state as search params, leaving out defaults so "Reset to default" gives a clean URL. */
export function encodeState(s: ReportState): URLSearchParams {
	const sp = new URLSearchParams();
	if (s.range !== DEFAULT_RANGE) sp.set('range', s.range);
	if (s.range === 'custom') {
		if (s.from) sp.set('from', s.from);
		if (s.to) sp.set('to', s.to);
	}
	for (const k of FILTER_KEYS) {
		const c = s.filters[k];
		if (!c?.values.length) continue;
		for (const v of c.values) sp.append(c.op === '!=' ? `not-${k}` : k, v);
	}
	return sp;
}

export const FILTER_LABELS: Record<FilterKey, string> = {
	sprint: 'Sprint',
	type: 'Work type',
	assignee: 'Assignee',
	status: 'Status',
	priority: 'Priority',
	label: 'Label'
};

/** GitHub option colors to design tokens, so each status keeps its own color in every chart. */
const TOKEN: Record<string, string> = {
	GRAY: 'var(--ba-priority-lowest)',
	BLUE: 'var(--ba-priority-low)',
	PURPLE: 'var(--ba-type-epic)',
	YELLOW: 'var(--ba-warning)',
	GREEN: 'var(--ba-success)',
	ORANGE: 'var(--ba-priority-high)',
	RED: 'var(--ba-danger)',
	PINK: 'var(--ba-flagged-icon)'
};
const FALLBACK = ['var(--ba-priority-low)', 'var(--ba-type-epic)', 'var(--ba-warning)', 'var(--ba-success)', 'var(--ba-priority-high)', 'var(--ba-priority-lowest)'];

/** One color per status id, by its GitHub color; a color already taken falls back to the next free one. */
export function statusColors(statuses: { id: string; color: string }[]): Map<string, string> {
	const used = new Set<string>();
	const out = new Map<string, string>();
	for (const s of statuses) {
		let c = TOKEN[s.color.toUpperCase()] ?? '';
		if (!c || used.has(c)) c = FALLBACK.find((f) => !used.has(f)) ?? 'var(--ba-text-muted)';
		used.add(c);
		out.set(s.id, c);
	}
	out.set('@none', 'var(--ba-border-input)');
	return out;
}

/** The choices each report filter chip offers, from the space and its items. */
export function filterOptions(
	space: { sprints: { id: string; title: string }[]; statuses: { id: string; name: string }[]; priorities: { id: string; name: string }[] } | null,
	items: { type: string | null; assignees: { login: string }[]; labels: { name: string }[] }[]
): Record<FilterKey, { value: string; label: string }[]> {
	const people = [...new Set(items.flatMap((i) => i.assignees.map((a) => a.login)))].sort();
	return {
		sprint: [...(space?.sprints ?? []).map((s) => ({ value: s.id, label: s.title })), { value: '@none', label: 'No sprint' }],
		type: [...new Set(items.map((i) => i.type).filter((t): t is string => !!t))].sort().map((t) => ({ value: t, label: t })),
		assignee: [{ value: '@me', label: 'Current user' }, { value: '@none', label: 'Unassigned' }, ...people.map((p) => ({ value: p, label: p }))],
		status: (space?.statuses ?? []).map((s) => ({ value: s.id, label: s.name })),
		priority: [...(space?.priorities ?? []).map((p) => ({ value: p.id, label: p.name })), { value: '@none', label: 'No priority' }],
		label: [...new Set(items.flatMap((i) => i.labels.map((l) => l.name)))].sort().map((l) => ({ value: l, label: l }))
	};
}

/** A fixed color per series position, for charts whose series are not statuses. */
export const SERIES_COLORS = ['var(--ba-accent)', 'var(--ba-success)', 'var(--ba-type-epic)', 'var(--ba-warning)', 'var(--ba-priority-high)', 'var(--ba-priority-low)', 'var(--ba-danger)'];
