import type { Board, Item, User } from '@boardapp/shared';
import { displayLabels } from '@boardapp/shared';

/** How the board groups its cards into horizontal lanes. */
export type LaneMode = 'none' | 'assignee' | 'epic' | 'story' | 'priority' | 'type' | 'label' | 'query';

export interface Lane {
	id: string;
	name: string;
	/** Assignee lanes: the person (null for the "Unassigned" lane). */
	user?: User | null;
	/** Epic lanes: the epic's key (null for "No epic"). */
	epicKey?: string | null;
	/** The catch-all lane (Unassigned, No epic, Everything else). */
	rest?: boolean;
	items: Item[];
}

export const NO_LANE = '__rest';

/** Lane modes the header select offers, from the board config. */
export function laneModes(board: Pick<Board, 'swimlanes'>): LaneMode[] {
	const out: LaneMode[] = ['none', 'assignee', 'epic', 'story', 'priority', 'type', 'label'];
	if (board.swimlanes.queries?.length) out.push('query');
	return out;
}

/** The board's own grouping: its saved view, else the swimlanes setting (unsupported modes fall back to none). */
export function savedLaneMode(board: Pick<Board, 'swimlanes'> & { view?: Board['view'] }): LaneMode {
	const modes = laneModes(board) as string[];
	const v = board.view?.lanes;
	if (v && modes.includes(v)) return v as LaneMode;
	const cfg = board.swimlanes.by;
	return modes.includes(cfg) ? (cfg as LaneMode) : 'none';
}

/** The mode in effect: the URL's `lanes=` when valid, else the board's saved grouping. */
export function laneModeFor(board: Pick<Board, 'swimlanes'> & { view?: Board['view'] }, fromUrl: string | null): LaneMode {
	if (fromUrl && (laneModes(board) as string[]).includes(fromUrl)) return fromUrl as LaneMode;
	return savedLaneMode(board);
}

/* Recent groupings (the Group menu's Recents), per person in this browser. */
const RECENT_KEY = 'boardapp:lanes:recent';
export const MAX_RECENT_LANES = 3;

/** The newest first, without `none`, at most three. */
export function pushRecent(list: string[], mode: string): string[] {
	if (mode === 'none') return list.slice(0, MAX_RECENT_LANES);
	return [mode, ...list.filter((m) => m !== mode)].slice(0, MAX_RECENT_LANES);
}
export function loadRecentLanes(): LaneMode[] {
	try {
		const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
		return Array.isArray(raw) ? (raw.filter((x) => typeof x === 'string') as LaneMode[]).slice(0, MAX_RECENT_LANES) : [];
	} catch {
		return [];
	}
}
export function saveRecentLane(mode: LaneMode): LaneMode[] {
	const next = pushRecent(loadRecentLanes(), mode) as LaneMode[];
	try {
		localStorage.setItem(RECENT_KEY, JSON.stringify(next));
	} catch {
		/* storage unavailable: no recents */
	}
	return next;
}

const label = (u: User) => u.name || u.login;

/**
 * Group items into lanes. Items keep their incoming order inside a lane.
 * - assignee: one lane per first assignee, sorted by name, "Unassigned" last.
 * - epic: one lane per parent epic, in the epics' rank order, "No epic" last.
 * - query: the first lane whose matcher accepts the item, then "Everything else".
 * Empty lanes are left out, except configured query lanes (so people see their lane exists).
 */
export function groupLanes(
	items: Item[],
	mode: LaneMode,
	opts: {
		allItems?: Item[];
		queries?: { name: string; match: (it: Item) => boolean }[];
		/** Priority lanes: the space's priorities, highest first. */
		priorities?: { id: string; name: string }[];
		/** Work type lanes: type names in the space's order. */
		types?: string[];
	} = {}
): Lane[] {
	if (mode === 'none') return [{ id: 'all', name: 'All', items }];
	if (mode === 'priority' || mode === 'type' || mode === 'label') return groupByValue(items, mode, opts);
	if (mode === 'assignee') {
		const lanes = new Map<string, Lane>();
		const rest: Lane = { id: NO_LANE, name: 'Unassigned', user: null, rest: true, items: [] };
		for (const it of items) {
			const u = it.assignees[0];
			if (!u) {
				rest.items.push(it);
				continue;
			}
			let l = lanes.get(u.login);
			if (!l) lanes.set(u.login, (l = { id: `u:${u.login}`, name: label(u), user: u, items: [] }));
			l.items.push(it);
		}
		const out = [...lanes.values()].sort((a, b) => a.name.localeCompare(b.name));
		return rest.items.length ? [...out, rest] : out;
	}
	if (mode === 'epic') {
		const byId = new Map((opts.allItems ?? items).map((i) => [i.id, i]));
		const lanes = new Map<string, Lane>();
		const rest: Lane = { id: NO_LANE, name: 'No epic', epicKey: null, rest: true, items: [] };
		for (const it of items) {
			const p = it.parentId ? byId.get(it.parentId) : undefined;
			if (!p || p.type !== 'Epic') {
				rest.items.push(it);
				continue;
			}
			let l = lanes.get(p.id);
			if (!l) lanes.set(p.id, (l = { id: `e:${p.id}`, name: p.title, epicKey: p.key, items: [] }));
			l.items.push(it);
		}
		const pos = (l: Lane) => byId.get(l.id.slice(2))?.position ?? 0;
		const out = [...lanes.values()].sort((a, b) => pos(a) - pos(b));
		return rest.items.length ? [...out, rest] : out;
	}
	if (mode === 'story') {
		// One lane per parent story (any non-epic parent) holding its sub-tasks, in the parents' rank order.
		const byId = new Map((opts.allItems ?? items).map((i) => [i.id, i]));
		const lanes = new Map<string, Lane>();
		const rest: Lane = { id: NO_LANE, name: 'Other work', epicKey: null, rest: true, items: [] };
		for (const it of items) {
			const p = it.parentId ? byId.get(it.parentId) : undefined;
			if (!p || p.type === 'Epic') {
				rest.items.push(it);
				continue;
			}
			let l = lanes.get(p.id);
			if (!l) lanes.set(p.id, (l = { id: `s:${p.id}`, name: p.title, epicKey: p.key, items: [] }));
			l.items.push(it);
		}
		const pos = (l: Lane) => byId.get(l.id.slice(2))?.position ?? 0;
		const out = [...lanes.values()].sort((a, b) => pos(a) - pos(b));
		return rest.items.length ? [...out, rest] : out;
	}
	const qs = opts.queries ?? [];
	const lanes: Lane[] = qs.map((q, i) => ({ id: `q:${i}`, name: q.name, items: [] }));
	const rest: Lane = { id: NO_LANE, name: 'Everything else', rest: true, items: [] };
	for (const it of items) {
		const i = qs.findIndex((q) => q.match(it));
		(i >= 0 ? lanes[i]! : rest).items.push(it);
	}
	return rest.items.length ? [...lanes, rest] : lanes;
}

/**
 * Lanes by one value per card:
 * - priority: in the space's priority order, "No priority" last;
 * - type: in the space's type order (unknown types after, by name), "No work type" last;
 * - label: the card's first label by name (field labels such as `type:*` do not count), lanes by name, "No label" last.
 */
function groupByValue(items: Item[], mode: 'priority' | 'type' | 'label', opts: { priorities?: { id: string; name: string }[]; types?: string[] }): Lane[] {
	const lanes = new Map<string, Lane>();
	const restName = mode === 'priority' ? 'No priority' : mode === 'type' ? 'No work type' : 'No label';
	const rest: Lane = { id: NO_LANE, name: restName, rest: true, items: [] };
	const prios = opts.priorities ?? [];
	for (const it of items) {
		let key: string | null = null;
		let name = '';
		if (mode === 'priority') {
			const p = it.priorityId ? prios.find((x) => x.id === it.priorityId) : undefined;
			if (p) [key, name] = [p.id, p.name];
		} else if (mode === 'type') {
			if (it.type) [key, name] = [it.type, it.type];
		} else {
			const first = displayLabels(it.labels)
				.map((l) => l.name)
				.sort((a, b) => a.localeCompare(b))[0];
			if (first) [key, name] = [first, first];
		}
		if (key == null) {
			rest.items.push(it);
			continue;
		}
		let l = lanes.get(key);
		if (!l) lanes.set(key, (l = { id: `${mode[0]}:${key}`, name, items: [] }));
		l.items.push(it);
	}
	const order = (l: Lane): number => {
		const k = l.id.slice(2);
		if (mode === 'priority') return prios.findIndex((p) => p.id === k);
		if (mode === 'type') {
			const i = (opts.types ?? []).indexOf(k);
			return i < 0 ? 1000 : i;
		}
		return 0;
	};
	const out = [...lanes.values()].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
	return rest.items.length ? [...out, rest] : out;
}

/** Collapsed lane ids per board, remembered in this browser. */
export function loadCollapsed(boardKey: string): Set<string> {
	try {
		const raw = localStorage.getItem(`boardapp:lanes:${boardKey}`);
		return new Set(raw ? (JSON.parse(raw) as string[]) : []);
	} catch {
		return new Set();
	}
}
/** Whether this browser remembers collapsed ids for the board (else the board's saved view applies). */
export function hasCollapsed(boardKey: string): boolean {
	try {
		return localStorage.getItem(`boardapp:lanes:${boardKey}`) !== null;
	} catch {
		return false;
	}
}
export function saveCollapsed(boardKey: string, ids: Set<string>): void {
	try {
		localStorage.setItem(`boardapp:lanes:${boardKey}`, JSON.stringify([...ids]));
	} catch {
		/* storage unavailable: lanes just reopen on reload */
	}
}
