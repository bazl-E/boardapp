import type { Item } from './domain';

/**
 * Board and backlog quick filters. Values inside one facet are OR'ed (assignee A or B),
 * facets are AND'ed (assignee A and type Bug), as on Jira's board filter bar.
 * Empty or missing facets match everything.
 */
export interface BoardFilter {
	text?: string; // title or key, case-insensitive
	assignees?: string[]; // logins, plus 'me' and 'unassigned'
	types?: string[]; // work type names; 'none' = no type
	labels?: string[]; // label names
	priorities?: string[]; // priority option ids; 'none' = no priority
	parents?: string[]; // parent (epic) issue ids; 'none' = no parent
	statuses?: string[]; // status option ids
	components?: string[]; // component names (label `component:<name>`)
	versions?: string[]; // milestone titles; 'none' = no version
	sprints?: string[]; // iteration ids; 'none' = backlog
	flagged?: boolean; // true = only flagged, false = only not flagged
	due?: DueFilter[];
	recentlyUpdated?: boolean; // updated in the last 24 hours
	reporters?: string[]; // reporter (issue author) logins, plus 'me'
	created?: DateFilter;
	updated?: DateFilter;
	resolutions?: ResolutionFilter[];
	watching?: boolean; // true = only items the viewer watches
	points?: PointsFilter;
	/** Advanced tab rules on GitHub Project custom fields (`Item.custom`), AND'ed. */
	fieldRules?: FieldRule[];
}

/**
 * A rule on a custom field value. `field` is the Project field id; `value` is text, a number, a
 * YYYY-MM-DD date or a single-select option id, depending on the field.
 */
export interface FieldRule {
	field: string;
	op: RuleOp;
	value?: string;
}
export type RuleOp = 'is' | 'isNot' | 'contains' | 'notContains' | 'before' | 'after' | 'gt' | 'lt' | 'empty' | 'notEmpty';
export const RULE_OPS: RuleOp[] = ['is', 'isNot', 'contains', 'notContains', 'before', 'after', 'gt', 'lt', 'empty', 'notEmpty'];
/** Operators that take no value. */
export const valueless = (op: RuleOp) => op === 'empty' || op === 'notEmpty';

/** Does a custom field value pass a rule. Empty values pass only `empty`, `notEmpty` fails them, and `isNot` / `notContains` keep them. */
export function ruleMatches(raw: string | number | undefined | null, r: FieldRule): boolean {
	const has = raw !== undefined && raw !== null && String(raw).trim() !== '';
	if (r.op === 'empty') return !has;
	if (r.op === 'notEmpty') return has;
	const v = (r.value ?? '').trim();
	const s = has ? String(raw) : '';
	switch (r.op) {
		case 'is':
			return has && lc(s) === lc(v);
		case 'isNot':
			return !has || lc(s) !== lc(v);
		case 'contains':
			return has && lc(s).includes(lc(v));
		case 'notContains':
			return !has || !lc(s).includes(lc(v));
		case 'before':
			return has && s.slice(0, 10) < v;
		case 'after':
			return has && s.slice(0, 10) > v;
		case 'gt':
		case 'lt': {
			const a = Number(raw);
			const b = Number(v);
			if (!has || v === '' || Number.isNaN(a) || Number.isNaN(b)) return false;
			return r.op === 'gt' ? a > b : a < b;
		}
	}
	return false;
}

/** URL form of a rule: `field~op~value` (each part URI-encoded). */
export function encodeRule(r: FieldRule): string {
	return [r.field, r.op, r.value ?? ''].map((x) => encodeURIComponent(x).replace(/~/g, '%7E')).join('~');
}
export function decodeRule(s: string): FieldRule | null {
	const parts = s.split('~');
	if (parts.length < 2 || parts.length > 3) return null;
	let field: string, op: string, value: string;
	try {
		[field, op, value] = [decodeURIComponent(parts[0]!), decodeURIComponent(parts[1]!), decodeURIComponent(parts[2] ?? '')];
	} catch {
		return null;
	}
	if (!field || !(RULE_OPS as string[]).includes(op)) return null;
	const rop = op as RuleOp;
	return valueless(rop) ? { field, op: rop } : { field, op: rop, value };
}
export type DueFilter = 'overdue' | 'thisWeek' | 'none';
/** 'today', 'last7', 'last30', or a custom range 'YYYY-MM-DD..YYYY-MM-DD' (either end may be empty). */
export type DateFilter = string;
export type ResolutionFilter = 'done' | 'wontDo' | 'duplicate' | 'unresolved';
export const RESOLUTIONS: ResolutionFilter[] = ['done', 'wontDo', 'duplicate', 'unresolved'];
/** 'none' (no estimate), or a range 'min..max' (either end may be empty). */
export type PointsFilter = string;

export interface FilterContext {
	me?: string; // signed-in login, for 'me'
	now?: Date; // defaults to new Date()
	/** Today as YYYY-MM-DD in the viewer's time zone; defaults to `now` in UTC. */
	today?: string;
}

export const FLAG_LABEL = 'flagged';
export const COMPONENT_PREFIX = 'component:';

const lc = (s: string) => s.toLowerCase();

/**
 * Labels that encode other fields and so never show as label chips or in the label picker:
 * `type:*` (work type in label mode), `component:*` (components) and `flagged` (the flag).
 */
export function isFieldLabel(name: string): boolean {
	const n = name.toLowerCase();
	return n === FLAG_LABEL || n.startsWith(COMPONENT_PREFIX) || n.startsWith('type:') || n.startsWith(AFFECTS_PREFIX);
}
/** Affects versions: `affects:<version>` labels (item Details panel). */
export const AFFECTS_PREFIX = 'affects:';
export function displayLabels<L extends { name: string }>(labels: L[]): L[] {
	return labels.filter((l) => !isFieldLabel(l.name));
}

const DAY = 86400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Parses a date filter into an inclusive test on an ISO date-time. Unknown values match nothing. */
export function dateFilterTest(v: DateFilter, now: Date, today: string): (iso: string | null | undefined) => boolean {
	const preset = v === 'today' ? 0 : v === 'last7' ? 7 : v === 'last30' ? 30 : null;
	if (preset === 0) return (iso) => !!iso && iso.slice(0, 10) === today;
	if (preset) {
		const since = now.getTime() - preset * DAY;
		return (iso) => !!iso && Date.parse(iso) >= since;
	}
	const m = /^([^.]*)\.\.([^.]*)$/.exec(v);
	if (!m) return () => false;
	const from = ISO_DAY.test(m[1]!) ? m[1]! : '';
	const to = ISO_DAY.test(m[2]!) ? m[2]! : '';
	if (!from && !to) return () => false;
	return (iso) => {
		if (!iso) return false;
		const d = iso.slice(0, 10);
		return (!from || d >= from) && (!to || d <= to);
	};
}
export function isDateFilter(v: string): boolean {
	return v === 'today' || v === 'last7' || v === 'last30' || /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.test(v) && v !== '..';
}

/** Parses a points filter ('none', '2..5', '3..', '..8'); null when it is not one. */
export function parsePoints(v: PointsFilter): { none: true } | { min?: number; max?: number } | null {
	if (v === 'none') return { none: true };
	const m = /^(\d+(?:\.\d+)?)?\.\.(\d+(?:\.\d+)?)?$/.exec(v);
	if (!m || (!m[1] && !m[2])) return null;
	return { ...(m[1] ? { min: Number(m[1]) } : {}), ...(m[2] ? { max: Number(m[2]) } : {}) };
}

export function resolutionOf(item: Pick<Item, 'state' | 'stateReason'>): ResolutionFilter {
	if (item.state === 'OPEN') return 'unresolved';
	if (item.stateReason === 'NOT_PLANNED') return 'wontDo';
	if (item.stateReason === 'DUPLICATE') return 'duplicate';
	return 'done';
}
const nonEmpty = <T>(a: T[] | undefined): a is T[] => !!a && a.length > 0;

export function isFlagged(item: Pick<Item, 'flagged' | 'labels'>): boolean {
	return item.flagged || item.labels.some((l) => lc(l.name) === FLAG_LABEL);
}

export function componentsOf(item: Pick<Item, 'labels'>): string[] {
	return item.labels.filter((l) => lc(l.name).startsWith(COMPONENT_PREFIX)).map((l) => l.name.slice(COMPONENT_PREFIX.length).trim());
}

function addDays(date: string, n: number): string {
	const d = new Date(date + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Monday..Sunday of the week containing `today`. */
export function weekRange(today: string): { start: string; end: string } {
	const dow = new Date(today + 'T00:00:00Z').getUTCDay(); // 0 Sunday
	const start = addDays(today, -((dow + 6) % 7));
	return { start, end: addDays(start, 6) };
}

export function isFilterEmpty(f: BoardFilter): boolean {
	return (
		!f.text?.trim() &&
		!nonEmpty(f.assignees) &&
		!nonEmpty(f.types) &&
		!nonEmpty(f.labels) &&
		!nonEmpty(f.priorities) &&
		!nonEmpty(f.parents) &&
		!nonEmpty(f.statuses) &&
		!nonEmpty(f.components) &&
		!nonEmpty(f.versions) &&
		!nonEmpty(f.sprints) &&
		f.flagged === undefined &&
		!nonEmpty(f.due) &&
		!f.recentlyUpdated &&
		!nonEmpty(f.reporters) &&
		!f.created &&
		!f.updated &&
		!nonEmpty(f.resolutions) &&
		!f.watching &&
		!f.points &&
		!nonEmpty(f.fieldRules)
	);
}

/** Build a predicate once, then use it in `items.filter(pred)`. */
export function makeItemFilter(f: BoardFilter, ctx: FilterContext = {}): (item: Item) => boolean {
	const now = ctx.now ?? new Date();
	const today = ctx.today ?? now.toISOString().slice(0, 10);
	const week = weekRange(today);
	const text = f.text?.trim().toLowerCase() ?? '';
	const assignees = nonEmpty(f.assignees) ? new Set(f.assignees.map((a) => (a === 'me' && ctx.me ? lc(ctx.me) : lc(a)))) : null;
	const types = nonEmpty(f.types) ? new Set(f.types.map(lc)) : null;
	const labels = nonEmpty(f.labels) ? new Set(f.labels.map(lc)) : null;
	const priorities = nonEmpty(f.priorities) ? new Set(f.priorities) : null;
	const parents = nonEmpty(f.parents) ? new Set(f.parents) : null;
	const statuses = nonEmpty(f.statuses) ? new Set(f.statuses) : null;
	const components = nonEmpty(f.components) ? new Set(f.components.map(lc)) : null;
	const versions = nonEmpty(f.versions) ? new Set(f.versions.map(lc)) : null;
	const sprints = nonEmpty(f.sprints) ? new Set(f.sprints) : null;
	const due = nonEmpty(f.due) ? new Set(f.due) : null;
	const updatedSince = now.getTime() - 24 * 3600 * 1000;
	const reporters = nonEmpty(f.reporters) ? new Set(f.reporters.map((a) => (a === 'me' && ctx.me ? lc(ctx.me) : lc(a)))) : null;
	const created = f.created ? dateFilterTest(f.created, now, today) : null;
	const updated = f.updated ? dateFilterTest(f.updated, now, today) : null;
	const resolutions = nonEmpty(f.resolutions) ? new Set(f.resolutions) : null;
	const points = f.points ? parsePoints(f.points) : null;
	const rules = nonEmpty(f.fieldRules) ? f.fieldRules : null;

	return (item) => {
		if (rules && !rules.every((r) => ruleMatches(item.custom?.[r.field], r))) return false;
		if (text && !item.title.toLowerCase().includes(text) && !item.key.toLowerCase().includes(text)) return false;
		if (assignees) {
			const ok =
				item.assignees.length === 0
					? assignees.has('unassigned')
					: item.assignees.some((a) => assignees.has(lc(a.login)));
			if (!ok) return false;
		}
		if (types && !types.has(item.type ? lc(item.type) : 'none')) return false;
		if (labels && !item.labels.some((l) => labels.has(lc(l.name)))) return false;
		if (priorities && !priorities.has(item.priorityId ?? 'none')) return false;
		if (parents && !parents.has(item.parentId ?? 'none')) return false;
		if (statuses && !(item.statusId && statuses.has(item.statusId))) return false;
		if (components && !componentsOf(item).some((c) => components.has(lc(c)))) return false;
		if (versions && !versions.has(item.milestone ? lc(item.milestone) : 'none')) return false;
		if (sprints && !sprints.has(item.sprintId ?? 'none')) return false;
		if (f.flagged !== undefined && isFlagged(item) !== f.flagged) return false;
		if (due) {
			const d = item.dueDate;
			const ok =
				(due.has('none') && !d) ||
				(due.has('overdue') && !!d && d < today && item.state === 'OPEN') ||
				(due.has('thisWeek') && !!d && d >= week.start && d <= week.end);
			if (!ok) return false;
		}
		if (f.recentlyUpdated && !(Date.parse(item.updatedAt) >= updatedSince)) return false;
		if (reporters && !(item.author && reporters.has(lc(item.author.login)))) return false;
		if (created && !created(item.createdAt)) return false;
		if (updated && !updated(item.updatedAt)) return false;
		if (resolutions && !resolutions.has(resolutionOf(item))) return false;
		if (f.watching && !item.watching) return false;
		if (f.points) {
			if (!points) return false;
			if ('none' in points) {
				if (item.points != null) return false;
			} else if (item.points == null || (points.min !== undefined && item.points < points.min) || (points.max !== undefined && item.points > points.max)) return false;
		}
		return true;
	};
}

export function filterItems(items: Item[], f: BoardFilter, ctx: FilterContext = {}): Item[] {
	if (isFilterEmpty(f)) return items;
	return items.filter(makeItemFilter(f, ctx));
}
