import { RESOLUTIONS, decodeRule, encodeRule, isDateFilter, parsePoints, type BoardFilter, type DueFilter, type ResolutionFilter } from '@boardapp/shared';

/**
 * Board and backlog filters in the URL query, so links keep them.
 * Lists are comma-separated; each value is URI-encoded first so commas inside values survive.
 *   ?q=login&a=me,unassigned&type=Bug&label=ux&prio=pr_high&epic=I_1&status=st_todo
 *   &comp=auth&ver=v0.1&sprint=it_1&flag=1&due=overdue&recent=1&cf=cf1,cf2
 *   &rep=me,riya-k&created=last7&updated=2026-12-01..2026-12-05&res=done,unresolved&watch=1&pts=2..5
 *   &fr=<field~op~value>,... (custom field rules from the Advanced tab)
 */
export interface UrlFilter extends BoardFilter {
	custom?: string[]; // custom filter ids from the board config
	query?: string; // query-language text from the Filter popover's Advanced or Query tab (`jq=`)
}

const LISTS: [keyof UrlFilter, string][] = [
	['assignees', 'a'],
	['types', 'type'],
	['labels', 'label'],
	['priorities', 'prio'],
	['parents', 'epic'],
	['statuses', 'status'],
	['components', 'comp'],
	['versions', 'ver'],
	['sprints', 'sprint'],
	['due', 'due'],
	['custom', 'cf'],
	['reporters', 'rep'],
	['resolutions', 'res']
];
const SINGLES: [keyof UrlFilter, string][] = [
	['created', 'created'],
	['updated', 'updated'],
	['points', 'pts'],
	['query', 'jq']
];

export const FILTER_PARAMS = ['q', 'flag', 'recent', 'watch', 'fr', ...LISTS.map(([, p]) => p), ...SINGLES.map(([, p]) => p)];

const enc = (vals: string[]) => vals.map(encodeURIComponent).join(',');
const dec = (s: string) =>
	s
		.split(',')
		.filter(Boolean)
		.map((v) => {
			try {
				return decodeURIComponent(v);
			} catch {
				return v;
			}
		});

export function encodeFilter(f: UrlFilter, into: URLSearchParams = new URLSearchParams()): URLSearchParams {
	for (const p of FILTER_PARAMS) into.delete(p);
	if (f.text?.trim()) into.set('q', f.text);
	for (const [k, p] of LISTS) {
		const v = f[k] as string[] | undefined;
		if (v && v.length) into.set(p, enc(v));
	}
	if (f.flagged !== undefined) into.set('flag', f.flagged ? '1' : '0');
	if (f.recentlyUpdated) into.set('recent', '1');
	if (f.watching) into.set('watch', '1');
	if (f.fieldRules?.length) into.set('fr', enc(f.fieldRules.map(encodeRule)));
	for (const [k, p] of SINGLES) {
		const v = f[k] as string | undefined;
		if (v) into.set(p, v);
	}
	return into;
}

export function decodeFilter(sp: Pick<URLSearchParams, 'get'>): UrlFilter {
	const f: UrlFilter = {};
	const q = sp.get('q');
	if (q) f.text = q;
	for (const [k, p] of LISTS) {
		const v = sp.get(p);
		if (v) (f as Record<string, unknown>)[k] = dec(v);
	}
	if (f.due) f.due = f.due.filter((d): d is DueFilter => d === 'overdue' || d === 'thisWeek' || d === 'none');
	const flag = sp.get('flag');
	if (flag === '1') f.flagged = true;
	if (flag === '0') f.flagged = false;
	if (sp.get('recent') === '1') f.recentlyUpdated = true;
	if (sp.get('watch') === '1') f.watching = true;
	const fr = sp.get('fr');
	if (fr) {
		const rules = dec(fr).map(decodeRule).filter((r) => r !== null);
		if (rules.length) f.fieldRules = rules;
	}
	if (f.resolutions) {
		f.resolutions = f.resolutions.filter((r): r is ResolutionFilter => (RESOLUTIONS as string[]).includes(r));
		if (!f.resolutions.length) delete f.resolutions;
	}
	for (const k of ['created', 'updated'] as const) {
		const v = sp.get(k);
		if (v && isDateFilter(v)) f[k] = v;
	}
	const jq = sp.get('jq');
	if (jq?.trim()) f.query = jq;
	const pts = sp.get('pts');
	if (pts && parsePoints(pts)) f.points = pts;
	return f;
}

/** How many filter facets are active (for the "Filter (3)" badge), not counting text, people and quick toggles. */
export function menuFilterCount(f: UrlFilter): number {
	const keys: (keyof UrlFilter)[] = ['types', 'labels', 'priorities', 'parents', 'statuses', 'components', 'versions', 'sprints', 'due', 'resolutions', 'reporters'];
	return (
		keys.reduce((n, k) => n + (((f[k] as unknown[] | undefined)?.length ?? 0) > 0 ? 1 : 0), 0) +
		(f.flagged !== undefined ? 1 : 0) +
		(f.created ? 1 : 0) +
		(f.updated ? 1 : 0) +
		(f.points ? 1 : 0) +
		(f.watching ? 1 : 0) +
		(f.fieldRules?.length ? 1 : 0)
	);
}

export function toggleIn(list: string[] | undefined, v: string): string[] {
	const s = list ?? [];
	return s.includes(v) ? s.filter((x) => x !== v) : [...s, v];
}
