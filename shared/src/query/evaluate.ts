import type { Item, SpaceDetail } from '../domain';
import { componentsOf, isFlagged } from '../filters';
import { QueryError } from './errors';
import { fieldDef, findFunction, functionFits, type QueryFieldName } from './fields';
import { ISO_DATE, REL_DATE } from './lexer';
import type { Expr, FieldRef, OrderTerm, QueryAst, ValueNode } from './parser';

export interface QueryContext {
	/** Signed-in login, for currentUser(). */
	me?: string;
	now?: Date;
	/** Space(s) the items belong to: resolves status, priority and sprint names and checks values. */
	space?: SpaceDetail | SpaceDetail[];
	/** Logins watching an item. */
	watchers?: (itemId: string) => string[] | Set<string>;
	/** Extra searchable text for `text ~` (description, comments). */
	texts?: (item: Item) => string;
	/** Description text for `description ~` (search only; without it the field matches nothing). */
	descriptions?: (item: Item) => string;
	/** All comment bodies of an item for `comment ~` (search only). */
	comments?: (item: Item) => string;
	/** Space key of an item; defaults to the part of its key before the first '-'. */
	spaceKeyOf?: (item: Item) => string;
	/** Team members for membersOf(). */
	teams?: Record<string, string[]>;
	/** Lets `parent = APP-3` match by key or title. */
	itemsById?: Map<string, Item> | Record<string, Item>;
	/**
	 * Item history for WAS and CHANGED (search only: the Worker reads the issue timeline for the hits, one extra
	 * GraphQL call per page of 50). Values are status names, logins and label names; matching ignores case.
	 */
	history?: (itemId: string) => HistoryEvent[];
	/** Keys of items linked to an item (blocks, blocked by), for `linked`. Without it `linked` matches nothing. */
	links?: (itemId: string) => string[];
	/** Votes on an item, for `votes`. Without it every item has 0. */
	votes?: (itemId: string) => number;
	/**
	 * When the signed-in person last opened an item (ISO timestamp), for `lastViewed` and workItemHistory().
	 * Search only: the Worker reads it from D1, one row per person and item. Without it the field matches
	 * nothing and workItemHistory() matches nothing.
	 */
	lastViewed?: (itemId: string) => string | null;
	/**
	 * Link types of an item (lowercase, from LINK_TYPES: blocks, is blocked by, clones, causes, parent, child...),
	 * for `linkType`. Without it only `parent` and `child` are known (from the item's parent and children).
	 */
	linkTypes?: (itemId: string) => string[];
	/** Fix versions (milestones) for releasedVersions() and the other version functions; `spaceKey` lets them take a space. */
	versions?: { title: string; state: 'open' | 'closed'; dueOn?: string | null; spaceKey?: string }[];
	/**
	 * Sprints with their state, for openSprints(), futureSprints() and closedSprints() when no `space` is given
	 * (cross-space search reads them from the hits' Projects). Names are not checked against this list.
	 */
	sprints?: { id: string; title: string; state: 'future' | 'active' | 'closed'; startDate?: string }[];
}

/**
 * The extra data a query needs from the caller: item history (WAS, CHANGED, updatedBy()), links (`linked`,
 * `linkType`, `linkedWorkItems()`), votes, the view history (`lastViewed`, `workItemHistory()`), the version
 * list (version functions) and sprint states (sprint functions, when no space is given). Callers fetch only
 * what is named.
 */
export function queryNeeds(ast: QueryAst): { history: boolean; links: boolean; linkTypes: boolean; votes: boolean; views: boolean; versions: boolean; sprints: boolean } {
	const out = { history: false, links: false, linkTypes: false, votes: false, views: false, versions: false, sprints: false };
	const seeValue = (v: ValueNode) => {
		if (v.kind !== 'func') return;
		if (v.name === 'updatedBy') out.history = true;
		if (v.name === 'linkedWorkItems') out.links = true;
		if (v.name === 'workItemHistory') out.views = true;
		if (/Version/.test(v.name)) out.versions = true;
		if (/Sprints$/.test(v.name)) out.sprints = true;
	};
	const seeField = (name: string) => {
		if (name === 'linked') out.links = true;
		if (name === 'linkType') out.linkTypes = true;
		if (name === 'votes') out.votes = true;
		if (name === 'lastViewed') out.views = true;
	};
	const visit = (e: Expr | null): void => {
		if (!e) return;
		if (e.type === 'and' || e.type === 'or') return (visit(e.left), visit(e.right));
		if (e.type === 'not') return visit(e.expr);
		seeField(e.field.name);
		if (e.type === 'history') out.history = true;
		if (e.type === 'cmp') seeValue(e.value);
		if (e.type === 'in' || e.type === 'history') e.values.forEach(seeValue);
	};
	visit(ast.where);
	for (const o of ast.orderBy) seeField(o.field.name);
	return out;
}

/** Work type levels used when no space is given (the built-in levels). */
const DEFAULT_LEVELS: Record<string, number> = { Epic: 1, Story: 0, Task: 0, Bug: 0, Subtask: -1 };

export interface HistoryEvent {
	field: 'status' | 'assignee' | 'labels';
	from: string | null;
	to: string | null;
	by: string | null;
	at: string;
}

export interface CompiledQuery {
	ast: QueryAst;
	filter: (item: Item) => boolean;
	/** Comparator from ORDER BY, or null when the query has none. */
	compare: ((a: Item, b: Item) => number) | null;
	orderBy: { field: QueryFieldName; dir: 'asc' | 'desc' }[];
}

const lc = (s: string) => s.toLowerCase();
const DAY = 86400000;
const UNIT: Record<string, number> = { m: 60000, h: 3600000, d: DAY, w: 7 * DAY };
const normCat = (s: string) => {
	const n = lc(s).replace(/[^a-z]/g, '');
	return n === 'new' || n === 'open' ? 'todo' : n === 'indeterminate' ? 'inprogress' : n === 'complete' || n === 'closed' ? 'done' : n;
};
const RES: Record<string, string[]> = {
	COMPLETED: ['done', 'completed', 'fixed'],
	NOT_PLANNED: ["won't do", 'wont do', 'not planned', 'not_planned', 'wontdo'],
	DUPLICATE: ['duplicate']
};

function startOfUtcDay(ms: number): number {
	return Math.floor(ms / DAY) * DAY;
}

/** Monday 00:00 UTC of the week containing `ms`. */
function startOfUtcWeek(ms: number): number {
	const d = startOfUtcDay(ms);
	const dow = new Date(d).getUTCDay();
	return d - ((dow + 6) % 7) * DAY;
}

/**
 * Calendar offset for the month and year functions: `-1` (default unit), `+2M`, `-1y`, `3w`, `-2d`, `4h`.
 * Capital M is months, lowercase m is minutes (as in Jira). Returns null for anything else.
 */
export function calendarOffset(text: string, defUnit: 'M' | 'y'): { months: number; ms: number } | null {
	const m = /^([-+]?\d+)([yMwdhm])?$/.exec(text.trim());
	if (!m) return null;
	const n = Number(m[1]);
	const u = m[2] ?? defUnit;
	if (u === 'y') return { months: 12 * n, ms: 0 };
	if (u === 'M') return { months: n, ms: 0 };
	return { months: 0, ms: n * UNIT[u]! };
}

/** First moment (UTC) of the month containing `ms`, moved by `months`. */
function startOfUtcMonth(ms: number, months: number): number {
	const d = new Date(ms);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}

function relMs(text: string, defUnit: string): number {
	const m = /^([-+]?\d+)([mhdw])?$/i.exec(text.trim());
	if (!m) return NaN;
	return Number(m[1]) * UNIT[lc(m[2] ?? defUnit)]!;
}

export interface DateValue {
	ms: number;
	/** Set for a plain YYYY-MM-DD, so `=` compares whole days. */
	day?: string;
}

/** Turn a date value node into a moment. Throws QueryError for something that is not a date. */
export function resolveDate(v: ValueNode, now: Date): DateValue {
	const t = now.getTime();
	if (v.kind === 'func') {
		const arg = v.args[0];
		const off = (unit: string) => {
			if (!arg) return 0;
			const ms = arg.kind === 'value' ? relMs(arg.text, unit) : NaN;
			if (Number.isNaN(ms)) throw new QueryError(`Expected an offset like -1d or 2w`, arg.start, arg.end);
			return ms;
		};
		switch (v.name) {
			case 'now':
				return { ms: t };
			case 'startOfDay':
				return { ms: startOfUtcDay(t) + off('d') };
			case 'endOfDay':
				return { ms: startOfUtcDay(t) + DAY - 1 + off('d') };
			case 'startOfWeek':
				return { ms: startOfUtcWeek(t) + off('w') };
			case 'endOfWeek':
				return { ms: startOfUtcWeek(t) + 7 * DAY - 1 + off('w') };
			case 'startOfMonth':
			case 'endOfMonth':
			case 'startOfYear':
			case 'endOfYear': {
				const year = v.name.endsWith('Year');
				const o = arg ? (arg.kind === 'value' ? calendarOffset(arg.text, year ? 'y' : 'M') : null) : { months: 0, ms: 0 };
				if (!o) throw new QueryError(`Expected an offset like -1, +2M or -1y`, arg!.start, arg!.end);
				// Months first, then the start or end of the period, then any day, week or hour offset.
				const base = year ? Date.UTC(new Date(t).getUTCFullYear(), 0, 1) : startOfUtcMonth(t, 0);
				const shifted = startOfUtcMonth(base, o.months);
				const end = v.name.startsWith('end') ? startOfUtcMonth(shifted, year ? 12 : 1) - 1 : shifted;
				return { ms: end + o.ms };
			}
		}
		throw new QueryError(`${v.name}() is not a date`, v.start, v.end);
	}
	if (v.token === 'rel' || REL_DATE.test(v.text)) return { ms: t + relMs(v.text, 'd') };
	if (ISO_DATE.test(v.text)) {
		const day = /^\d{4}-\d{2}-\d{2}$/.test(v.text) ? v.text : undefined;
		const ms = Date.parse(day ? v.text + 'T00:00:00Z' : v.text);
		if (!Number.isNaN(ms)) return { ms, day };
	}
	throw new QueryError(`Expected a date like 2026-12-01, -7d or startOfDay(), found '${v.text}'`, v.start, v.end);
}

function dayOf(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export function compileAst(ast: QueryAst, ctx: QueryContext = {}): CompiledQuery {
	const now = ctx.now ?? new Date();
	const spaces = !ctx.space ? [] : Array.isArray(ctx.space) ? ctx.space : [ctx.space];
	const statuses = spaces.flatMap((s) => s.statuses);
	const priorities = spaces.flatMap((s) => s.priorities);
	const spaceSprints = spaces.flatMap((s) => s.sprints);
	const sprints: { id: string; title: string; state: 'future' | 'active' | 'closed'; startDate?: string }[] = [...spaceSprints, ...(ctx.sprints ?? [])];
	const statusById = new Map(statuses.map((s) => [s.id, s]));
	const priorityById = new Map(priorities.map((p) => [p.id, p]));
	const sprintById = new Map(sprints.map((s) => [s.id, s]));
	const statusIndex = new Map<string, number>();
	for (const s of spaces) s.statuses.forEach((o, i) => statusIndex.set(o.id, i));
	const priorityIndex = new Map<string, number>();
	for (const s of spaces) s.priorities.forEach((o, i) => priorityIndex.set(o.id, s.priorities.length - i));
	const me = ctx.me ? lc(ctx.me) : '';
	const itemById = (id: string): Item | undefined =>
		ctx.itemsById instanceof Map ? ctx.itemsById.get(id) : ctx.itemsById ? ctx.itemsById[id] : undefined;
	const spaceKey = ctx.spaceKeyOf ?? ((it: Item) => it.key.split('-')[0] ?? '');
	const extra = (it: Item) =>
		it as Item & { createdAt?: string; closedAt?: string | null; author?: { login: string } | null; watching?: boolean };
	// Work type levels (lowercased names) for hierarchyLevel and the work type functions.
	const levels = new Map<string, number>();
	for (const [k, v] of Object.entries(DEFAULT_LEVELS)) levels.set(lc(k), v);
	for (const s of spaces) for (const [k, v] of Object.entries(s.config?.workTypes?.levels ?? {})) levels.set(lc(k), v);
	const levelOf = (it: Item) => levels.get(lc(it.type ?? '')) ?? 0;
	// Items with children, for `linkType = child` (`parent` needs only the item itself).
	let parents: Set<string> | null = null;
	const hasChildren = (it: Item) => {
		if (!parents) {
			const all = ctx.itemsById instanceof Map ? [...ctx.itemsById.values()] : Object.values(ctx.itemsById ?? {});
			parents = new Set(all.map((x) => x.parentId).filter((x): x is string => !!x));
		}
		return parents.has(it.id);
	};
	const userArg = (a: ValueNode | undefined): string => (!a ? me : a.kind === 'func' ? (a.name === 'currentUser' ? me : '') : lc(a.text.replace(/^@/, '')));
	/** Versions for the version functions, of one space when an argument names it. */
	function versionsFor(v: ValueNode & { kind: 'func' }) {
		const a = v.args[0];
		const key = a && a.kind === 'value' ? lc(a.text) : '';
		const all = ctx.versions ?? [];
		return key ? all.filter((x) => lc(x.spaceKey ?? '') === key) : all;
	}
	const dueMs = (d: string | null | undefined) => (d ? Date.parse(d.length === 10 ? d + 'T00:00:00Z' : d) : NaN);

	/** Lowercased values of an item for equality fields. */
	function tokens(f: QueryFieldName, it: Item): string[] {
		switch (f) {
			case 'space': {
				const out = [lc(spaceKey(it))];
				if (spaces.length === 1) out.push(lc(spaces[0]!.id), lc(spaces[0]!.name));
				return out;
			}
			case 'type':
				return it.type ? [lc(it.type)] : [];
			case 'status': {
				if (!it.statusId) return [];
				const s = statusById.get(it.statusId);
				return s ? [lc(s.id), lc(s.name)] : [lc(it.statusId)];
			}
			case 'statusCategory': {
				const s = it.statusId ? statusById.get(it.statusId) : undefined;
				return s ? [s.category] : [];
			}
			case 'priority': {
				if (!it.priorityId) return [];
				const p = priorityById.get(it.priorityId);
				return p ? [lc(p.id), lc(p.name)] : [lc(it.priorityId)];
			}
			case 'sprint': {
				if (!it.sprintId) return [];
				const s = sprintById.get(it.sprintId);
				return s ? [lc(s.id), lc(s.title)] : [lc(it.sprintId)];
			}
			case 'assignee':
				return it.assignees.map((a) => lc(a.login));
			case 'reporter': {
				const a = extra(it).author;
				return a ? [lc(a.login)] : [];
			}
			case 'linked':
				return ctx.links ? ctx.links(it.id).map(lc) : [];
			case 'linkType': {
				const out = new Set((ctx.linkTypes ? ctx.linkTypes(it.id) : []).map(lc));
				if (it.parentId) out.add('parent');
				if (hasChildren(it)) out.add('child');
				return [...out];
			}
			case 'parentEpic': {
				// Nearest ancestor of type Epic, else the topmost ancestor.
				let cur = it.parentId ? itemById(it.parentId) : undefined;
				let top: Item | undefined;
				for (let guard = 0; cur && guard < 10; guard++) {
					if (lc(cur.type ?? '') === 'epic') return [lc(cur.key), lc(cur.title), lc(cur.id)];
					top = cur;
					cur = cur.parentId ? itemById(cur.parentId) : undefined;
				}
				return top ? [lc(top.key), lc(top.title), lc(top.id)] : [];
			}
			case 'watcher':
				if (ctx.watchers) return [...ctx.watchers(it.id)].map(lc);
				// List items carry `watching` for the signed-in user only.
				return extra(it).watching && me ? [me] : [];
			case 'labels':
				return it.labels.map((l) => lc(l.name));
			case 'component':
				return componentsOf(it).map(lc);
			case 'fixVersion':
				return it.milestone ? [lc(it.milestone)] : [];
			case 'parent': {
				if (!it.parentId) return [];
				const p = itemById(it.parentId);
				return p ? [lc(it.parentId), lc(p.key), lc(p.title)] : [lc(it.parentId)];
			}
			case 'resolution':
				return it.state === 'CLOSED' && it.stateReason ? (RES[it.stateReason] ?? []) : it.state === 'CLOSED' ? RES.COMPLETED! : [];
			case 'key':
				return [lc(it.key)];
			default:
				return [];
		}
	}

	function dateOf(f: QueryFieldName, it: Item): number | null {
		if (f === 'lastViewed') {
			const at = ctx.lastViewed ? ctx.lastViewed(it.id) : null;
			if (!at) return null;
			const ms = Date.parse(at);
			return Number.isNaN(ms) ? null : ms;
		}
		const s =
			f === 'updated'
				? it.updatedAt
				: f === 'due'
					? it.dueDate
					: f === 'resolved'
						? // Closed date; items without closedAt (list rows) use their last update when closed.
							it.state === 'CLOSED'
							? (extra(it).closedAt ?? it.updatedAt)
							: null
						: extra(it).createdAt;
		if (!s) return null;
		const ms = Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s);
		return Number.isNaN(ms) ? null : ms;
	}

	function numberOf(f: QueryFieldName, it: Item): number | null {
		if (f === 'votes') return ctx.votes ? ctx.votes(it.id) : 0;
		if (f === 'hierarchyLevel') return levelOf(it);
		return f === 'number' ? it.number : it.points;
	}

	function checkName(v: ValueNode & { kind: 'value' }, list: { id: string; name: string }[], what: string, plural: string): void {
		if (!list.length) return;
		const t = lc(v.text);
		if (list.some((o) => lc(o.name) === t || lc(o.id) === t)) return;
		const names = [...new Set(list.map((o) => o.name))].join(', ');
		throw new QueryError(`Unknown ${what} '${v.text}'. ${plural}: ${names}`, v.start, v.end);
	}

	/** Lowercased tokens a value stands for, for equality fields. */
	function valueTokens(field: FieldRef, v: ValueNode): string[] {
		const def = fieldDef(field.name);
		if (v.kind === 'func') {
			const fn = findFunction(v.name)!;
			if (!functionFits(fn, def.name, def.kind)) throw new QueryError(`${fn.name}() cannot be used with ${def.name}`, v.start, v.end);
			switch (fn.name) {
				case 'releasedVersions':
					return versionsFor(v).filter((x) => x.state === 'closed').map((x) => lc(x.title));
				case 'unreleasedVersions':
					return versionsFor(v).filter((x) => x.state === 'open').map((x) => lc(x.title));
				case 'latestReleasedVersion': {
					// Latest by date; undated releases count only when none has a date (then the last listed).
					const rel = versionsFor(v).filter((x) => x.state === 'closed');
					const dated = rel.filter((x) => !Number.isNaN(dueMs(x.dueOn))).sort((a, b) => dueMs(b.dueOn) - dueMs(a.dueOn));
					const pick = dated[0] ?? rel.at(-1);
					return pick ? [lc(pick.title)] : [];
				}
				case 'earliestUnreleasedVersion': {
					const open = versionsFor(v).filter((x) => x.state === 'open');
					const dated = open.filter((x) => !Number.isNaN(dueMs(x.dueOn))).sort((a, b) => dueMs(a.dueOn) - dueMs(b.dueOn));
					const pick = dated[0] ?? open[0];
					return pick ? [lc(pick.title)] : [];
				}
				case 'standardWorkTypes':
					return [...levels].filter(([, l]) => l >= 0).map(([k]) => k);
				case 'subtaskWorkTypes':
					return [...levels].filter(([, l]) => l < 0).map(([k]) => k);
				case 'componentsLeadByUser': {
					const who = userArg(v.args[0]);
					if (!who) return [];
					return spaces.flatMap((s) => Object.entries(s.config?.components ?? {}).filter(([, c]) => !!c.lead && lc(c.lead) === who).map(([name]) => lc(name)));
				}
				case 'currentUser':
					return me ? [me] : [];
				case 'membersOf': {
					const a = v.args[0];
					const team = a && a.kind === 'value' ? a.text : '';
					const entry = Object.entries(ctx.teams ?? {}).find(([k]) => lc(k) === lc(team));
					return (entry?.[1] ?? []).map(lc);
				}
				case 'openSprints':
					return sprints.filter((s) => s.state === 'active').map((s) => lc(s.id));
				case 'futureSprints':
					return sprints.filter((s) => s.state === 'future').map((s) => lc(s.id));
				case 'closedSprints':
					return sprints.filter((s) => s.state === 'closed').map((s) => lc(s.id));
			}
			throw new QueryError(`${fn.name}() cannot be used with ${def.name}`, v.start, v.end);
		}
		if (field.name === 'status') checkName(v, statuses, 'status', 'Statuses');
		if (field.name === 'priority') checkName(v, priorities, 'priority', 'Priorities');
		if (field.name === 'sprint') checkName(v, spaceSprints.map((s) => ({ id: s.id, name: s.title })), 'sprint', 'Sprints');
		if (field.name === 'statusCategory') {
			const c = normCat(v.text);
			if (!['todo', 'inprogress', 'done'].includes(c))
				throw new QueryError(`Unknown status category '${v.text}'. Use "To Do", "In Progress" or Done`, v.start, v.end);
			return [c];
		}
		if (field.name === 'resolution') {
			const t = lc(v.text);
			const hit = Object.values(RES).find((names) => names.includes(t));
			if (!hit) throw new QueryError(`Unknown resolution '${v.text}'. Use Done, "Won't do" or Duplicate`, v.start, v.end);
			return hit;
		}
		return [lc(v.text)];
	}

	function numberValue(v: ValueNode): number {
		if (v.kind === 'value' && v.token === 'number') return Number(v.text);
		throw new QueryError(`Expected a number, found '${v.kind === 'func' ? v.name + '()' : v.text}'`, v.start, v.end);
	}

	function boolValue(v: ValueNode): boolean {
		const t = v.kind === 'value' ? lc(v.text) : '';
		if (['true', 'yes', '1'].includes(t)) return true;
		if (['false', 'no', '0'].includes(t)) return false;
		throw new QueryError(`Expected true or false`, v.start, v.end);
	}

	type Pred = (it: Item) => boolean;

	function eqPred(field: FieldRef, values: ValueNode[], negated: boolean): Pred {
		const def = fieldDef(field.name);
		if (def.kind === 'date') {
			const ds = values.map((v) => resolveDate(v, now));
			return (it) => {
				const ms = dateOf(field.name, it);
				if (ms === null) return false;
				const hit = ds.some((d) => (d.day ? dayOf(ms) === d.day : ms === d.ms));
				return negated ? !hit : hit;
			};
		}
		if (def.kind === 'number') {
			const ns = values.map(numberValue);
			return (it) => {
				const n = numberOf(field.name, it);
				if (n === null) return false;
				return ns.includes(n) !== negated;
			};
		}
		if (def.kind === 'bool') {
			const b = boolValue(values[0]!);
			return (it) => (isFlagged(it) === b) !== negated;
		}
		// `key IN updatedBy(user, from, to)` is a test on the item's history, not a list of keys.
		const byUser = values.filter((v): v is ValueNode & { kind: 'func' } => v.kind === 'func' && v.name === 'updatedBy');
		// `issue IN watchedWorkItems()` and friends test the item itself, not a list of keys.
		const membership = ['watchedWorkItems', 'linkedWorkItems', 'parentEpic', 'workItemHistory'];
		const memberFns = values.filter((v): v is ValueNode & { kind: 'func' } => v.kind === 'func' && membership.includes(v.name));
		const rest = values.filter((v) => !(v.kind === 'func' && (v.name === 'updatedBy' || membership.includes(v.name))));
		const set = new Set(rest.flatMap((v) => valueTokens(field, v)));
		const updated = byUser.map((v) => updatedByPred(field, v));
		const member = memberFns.map((v) => membershipPred(field, v));
		return (it) => {
			const t = tokens(field.name, it);
			if (negated) return t.length > 0 && !t.some((x) => set.has(x)) && !updated.some((p) => p(it)) && !member.some((p) => p(it));
			return t.some((x) => set.has(x)) || updated.some((p) => p(it)) || member.some((p) => p(it));
		};
	}

	/** updatedBy(user, from?, to?): the person created the item or changed its status, assignee or labels in the range. */
	function updatedByPred(field: FieldRef, v: ValueNode & { kind: 'func' }): Pred {
		if (!functionFits(findFunction('updatedBy')!, field.name, fieldDef(field.name).kind)) throw new QueryError(`updatedBy() cannot be used with ${field.name}`, v.start, v.end);
		const history = ctx.history;
		if (!history) throw new QueryError('updatedBy() needs the item history; use it in search, not on a board', v.start, v.end);
		const who = userArg(v.args[0]);
		if (!v.args[0]) throw new QueryError('updatedBy() needs a login, for example updatedBy(currentUser())', v.start, v.end);
		const from = v.args[1] ? resolveDate(v.args[1], now).ms : -Infinity;
		const toArg = v.args[2] ? resolveDate(v.args[2], now) : null;
		const to = toArg ? (toArg.day ? toArg.ms + DAY - 1 : toArg.ms) : Infinity;
		const inRange = (at: string | undefined | null) => {
			const ms = at ? Date.parse(at) : NaN;
			return !Number.isNaN(ms) && ms >= from && ms <= to;
		};
		return (it) => {
			if (!who) return false;
			const x = extra(it);
			if (x.author && lc(x.author.login) === who && inRange(x.createdAt)) return true;
			return history(it.id).some((h) => !!h.by && lc(h.by) === who && inRange(h.at));
		};
	}

	/** watchedWorkItems(), linkedWorkItems(key), parentEpic(key) and workItemHistory(): the item watched by you, linked to the key, under the epic, or opened by you. */
	function membershipPred(field: FieldRef, v: ValueNode & { kind: 'func' }): Pred {
		if (!functionFits(findFunction(v.name)!, field.name, fieldDef(field.name).kind))
			throw new QueryError(`${v.name}() cannot be used with ${field.name}`, v.start, v.end);
		if (v.name === 'watchedWorkItems') return (it) => !!me && tokens('watcher', it).includes(me);
		if (v.name === 'workItemHistory') {
			const lastViewed = ctx.lastViewed;
			return (it) => !!me && !!lastViewed && lastViewed(it.id) !== null;
		}
		const a = v.args[0];
		if (!a || a.kind !== 'value') throw new QueryError(`${v.name}() needs an item key, for example ${v.name}(APP-12)`, v.start, v.end);
		const want = lc(a.text);
		const f: QueryFieldName = v.name === 'linkedWorkItems' ? 'linked' : 'parentEpic';
		return (it) => tokens(f, it).includes(want);
	}

	function compile(e: Expr): Pred {
		switch (e.type) {
			case 'and': {
				const l = compile(e.left);
				const r = compile(e.right);
				return (it) => l(it) && r(it);
			}
			case 'or': {
				const l = compile(e.left);
				const r = compile(e.right);
				return (it) => l(it) || r(it);
			}
			case 'not': {
				const p = compile(e.expr);
				return (it) => !p(it);
			}
			case 'history': {
				const history = ctx.history;
				if (!history) throw new QueryError(`${e.op.toUpperCase()} needs the item history; use it in search, not on a board`, e.start, e.end);
				const field = e.field.name as HistoryEvent['field'];
				const evsOf = (it: Item) => history(it.id).filter((h) => h.field === field);
				if (e.op === 'was') {
					const want = new Set(e.values.flatMap((v) => valueTokens(e.field, v)));
					return (it) => {
						const had = new Set(tokens(e.field.name, it));
						for (const h of evsOf(it)) for (const v of [h.from, h.to]) if (v) had.add(lc(v));
						const hit = [...want].some((w) => had.has(w));
						return hit !== e.negated;
					};
				}
				const checks = (e.mods ?? []).map(({ kw, value }): ((h: HistoryEvent) => boolean) => {
					if (kw === 'from' || kw === 'to') {
						const want = new Set(valueTokens(e.field, value));
						return (h) => !!h[kw] && want.has(lc(h[kw]!));
					}
					if (kw === 'by') {
						const want = new Set(valueTokens({ ...e.field, name: 'assignee' }, value));
						return (h) => !!h.by && want.has(lc(h.by));
					}
					const t = resolveDate(value, now).ms;
					if (kw === 'after') return (h) => Date.parse(h.at) > t;
					if (kw === 'before') return (h) => Date.parse(h.at) < t;
					return (h) => Math.abs(Date.parse(h.at) - t) < DAY; // ON, DURING: that day
				});
				return (it) => evsOf(it).some((h) => checks.every((c) => c(h)));
			}
			case 'empty': {
				const def = fieldDef(e.field.name);
				const isEmpty: Pred =
					def.kind === 'date'
						? (it) => dateOf(e.field.name, it) === null
						: def.kind === 'number'
							? (it) => numberOf(e.field.name, it) === null
							: (it) => tokens(e.field.name, it).length === 0;
				return e.negated ? (it) => !isEmpty(it) : isEmpty;
			}
			case 'in':
				return eqPred(e.field, e.values, e.negated);
			case 'cmp': {
				const { field, op, value } = e;
				const def = fieldDef(field.name);
				if (op === '=' || op === '!=') return eqPred(field, [value], op === '!=');
				if (op === '~' || op === '!~') {
					if (value.kind === 'func') throw new QueryError(`Expected text, found ${value.name}()`, value.start, value.end);
					const terms = lc(value.text)
						.replace(/\*/g, ' ')
						.split(/\s+/)
						.filter(Boolean);
					const hay = (it: Item) =>
						field.name === 'summary'
							? lc(it.title)
							: field.name === 'description'
								? lc(ctx.descriptions ? ctx.descriptions(it) : '')
								: field.name === 'comment'
									? lc(ctx.comments ? ctx.comments(it) : '')
									: lc(`${it.title} ${it.key} ${ctx.texts ? ctx.texts(it) : ''}`);
					const p: Pred = (it) => {
						const h = hay(it);
						return terms.every((t) => h.includes(t));
					};
					return op === '~' ? p : (it) => !p(it);
				}
				let get: (it: Item) => number | null;
				let target: number;
				if (def.kind === 'date') {
					const d = resolveDate(value, now);
					target = d.ms;
					get = (it) => dateOf(field.name, it);
					// For a whole day, `> 2026-12-01` means after that day.
					if (d.day && (op === '>' || op === '<=')) target = d.ms + DAY - 1;
				} else {
					target = numberValue(value);
					get = (it) => numberOf(field.name, it);
				}
				return (it) => {
					const v = get(it);
					if (v === null) return false;
					return op === '>' ? v > target : op === '>=' ? v >= target : op === '<' ? v < target : v <= target;
				};
			}
		}
	}

	function sortKey(f: QueryFieldName, it: Item): string | number | null {
		switch (f) {
			case 'rank':
				return it.position;
			case 'key':
				return it.number;
			case 'number':
				return it.number;
			case 'priority':
				return it.priorityId ? (priorityIndex.get(it.priorityId) ?? null) : null;
			case 'status':
				return it.statusId ? (statusIndex.get(it.statusId) ?? null) : null;
			case 'created':
			case 'updated':
			case 'resolved':
			case 'due':
			case 'lastViewed':
				return dateOf(f, it);
			case 'storyPoints':
				return it.points;
			case 'votes':
				return numberOf('votes', it);
			case 'hierarchyLevel':
				return levelOf(it);
			case 'flagged':
				return isFlagged(it) ? 1 : 0;
			case 'summary':
				return lc(it.title);
			case 'sprint': {
				const s = it.sprintId ? sprintById.get(it.sprintId) : undefined;
				return s?.startDate ?? null;
			}
			default:
				return tokens(f, it).at(-1) ?? null;
		}
	}

	const where = ast.where ? compile(ast.where) : () => true;
	const terms: OrderTerm[] = ast.orderBy;
	const compare = terms.length
		? (a: Item, b: Item) => {
				for (const t of terms) {
					const x = sortKey(t.field.name, a);
					const y = sortKey(t.field.name, b);
					if (x === y) continue;
					if (x === null) return 1; // empty values last either way
					if (y === null) return -1;
					const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
					if (c !== 0) return t.dir === 'desc' ? -c : c;
				}
				return 0;
			}
		: null;
	return { ast, filter: where, compare, orderBy: terms.map((t) => ({ field: t.field.name, dir: t.dir })) };
}
