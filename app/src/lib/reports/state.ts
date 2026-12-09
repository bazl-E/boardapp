// Reports filters in the URL: `range=30d` (or `from` and `to` with `range=custom`) and one param per filter,
// `assignee=@me,riya-k`, with a `!` prefix for "is not" (`status=!st_done`). Values are URI-encoded.
import { FILTER_KEYS, RANGE_PRESETS, type FilterKey, type RangePreset, type ReportFilters } from '@boardapp/shared/reports/aggregate';

export interface ReportState {
	range: RangePreset;
	from?: string;
	to?: string;
	filters: ReportFilters;
}

export const DEFAULT_RANGE: RangePreset = '30d';

export function decodeState(sp: URLSearchParams): ReportState {
	const r = sp.get('range') as RangePreset | null;
	const range = RANGE_PRESETS.some((p) => p.id === r) ? r! : DEFAULT_RANGE;
	const filters: ReportFilters = {};
	for (const k of FILTER_KEYS) {
		const raw = sp.get(k);
		if (!raw) continue;
		const not = raw.startsWith('!');
		const values = (not ? raw.slice(1) : raw)
			.split(',')
			.filter(Boolean)
			.map((v) => {
				try {
					return decodeURIComponent(v);
				} catch {
					return v;
				}
			});
		if (values.length) filters[k] = { op: not ? '!=' : '=', values };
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
		sp.set(k, (c.op === '!=' ? '!' : '') + c.values.map(encodeURIComponent).join(','));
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
