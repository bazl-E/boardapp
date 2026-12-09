import type { Board, Item, User } from '@boardapp/shared';

/** How the board groups its cards into horizontal lanes. */
export type LaneMode = 'none' | 'assignee' | 'epic' | 'story' | 'query';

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
	const out: LaneMode[] = ['none', 'assignee', 'epic', 'story'];
	if (board.swimlanes.queries?.length) out.push('query');
	return out;
}

/** The mode in effect: the URL's `lanes=` when valid, else the board config (unsupported config modes fall back to none). */
export function laneModeFor(board: Pick<Board, 'swimlanes'>, fromUrl: string | null): LaneMode {
	const modes = laneModes(board);
	if (fromUrl && (modes as string[]).includes(fromUrl)) return fromUrl as LaneMode;
	const cfg = board.swimlanes.by;
	return (modes as string[]).includes(cfg) ? (cfg as LaneMode) : 'none';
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
	opts: { allItems?: Item[]; queries?: { name: string; match: (it: Item) => boolean }[] } = {}
): Lane[] {
	if (mode === 'none') return [{ id: 'all', name: 'All', items }];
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

/** Collapsed lane ids per board, remembered in this browser. */
export function loadCollapsed(boardKey: string): Set<string> {
	try {
		const raw = localStorage.getItem(`boardapp:lanes:${boardKey}`);
		return new Set(raw ? (JSON.parse(raw) as string[]) : []);
	} catch {
		return new Set();
	}
}
export function saveCollapsed(boardKey: string, ids: Set<string>): void {
	try {
		localStorage.setItem(`boardapp:lanes:${boardKey}`, JSON.stringify([...ids]));
	} catch {
		/* storage unavailable: lanes just reopen on reload */
	}
}
