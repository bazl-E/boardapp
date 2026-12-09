import type { BoardColumn, Item, Priority, SpaceDetail, Sprint, StatusOption } from '@boardapp/shared';

/**
 * Which status a drop sets.
 * - Dropped on a status zone (multi-status column): that status.
 * - Dropped in the column's list and the item already has one of the column's statuses: keep it (a rank move).
 * - Otherwise: the column's first status.
 * Returns null when the column has no statuses (nothing to set).
 */
export function resolveDropStatus(column: Pick<BoardColumn, 'statuses'>, currentStatusId: string | null, zoneStatusId?: string | null): string | null {
	if (zoneStatusId && column.statuses.includes(zoneStatusId)) return zoneStatusId;
	if (currentStatusId && column.statuses.includes(currentStatusId)) return currentStatusId;
	return column.statuses[0] ?? null;
}

/** The item a moved item should sit after, given the new ordered list it is in. null = first. */
export function afterItemIdFor(list: Pick<Item, 'id'>[], itemId: string): string | null {
	const i = list.findIndex((x) => x.id === itemId);
	return i > 0 ? list[i - 1]!.id : null;
}

export type WipState = 'over' | 'under' | 'ok';
export function wipState(count: number, col: Pick<BoardColumn, 'min' | 'max'>): WipState {
	if (col.max != null && count > col.max) return 'over';
	if (col.min != null && count < col.min) return 'under';
	return 'ok';
}

export const byPosition = (a: Item, b: Item) => a.position - b.position;

/** Items per column, in rank order. Items whose status maps to no column are left out. */
export function groupByColumn(items: Item[], columns: BoardColumn[]): Item[][] {
	const colOf = new Map<string, number>();
	columns.forEach((c, i) => c.statuses.forEach((s) => colOf.set(s, i)));
	const out: Item[][] = columns.map(() => []);
	for (const it of [...items].sort(byPosition)) {
		const i = it.statusId ? colOf.get(it.statusId) : undefined;
		if (i !== undefined) out[i]!.push(it);
	}
	return out;
}

export function activeSprint(space: Pick<SpaceDetail, 'sprints'>): Sprint | null {
	return space.sprints.find((s) => s.state === 'active') ?? null;
}

export function sprintEnd(sp: Pick<Sprint, 'startDate' | 'duration'>): string {
	const d = new Date(sp.startDate + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + sp.duration - 1);
	return d.toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
	const d = new Date(date + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

export function todayIso(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fmtDate(iso: string | null | undefined): string {
	if (!iso) return '';
	const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
	return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function timeAgo(iso: string): string {
	const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
	if (s < 60) return 'just now';
	if (s < 3600) return `${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
	const d = Math.floor(s / 86400);
	return d === 1 ? 'yesterday' : `${d} days ago`;
}

export type PriorityRole = 'highest' | 'high' | 'medium' | 'low' | 'lowest';
const ROLES: PriorityRole[] = ['highest', 'high', 'medium', 'low', 'lowest'];
/** Map a priority to an icon role: by name when it is one of the five, else by its place in the list. */
export function priorityRole(p: Priority, all: Priority[]): PriorityRole {
	const n = p.name.toLowerCase() as PriorityRole;
	if (ROLES.includes(n)) return n;
	const i = all.findIndex((x) => x.id === p.id);
	const scaled = all.length <= 1 ? 2 : Math.round((i / (all.length - 1)) * 4);
	return ROLES[Math.min(4, Math.max(0, scaled))]!;
}

export function statusById(space: Pick<SpaceDetail, 'statuses'>, id: string | null | undefined): StatusOption | undefined {
	return id ? space.statuses.find((s) => s.id === id) : undefined;
}

export function initials(name: string): string {
	const parts = name.trim().split(/[\s_-]+/).filter(Boolean);
	return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

export function suggestKey(name: string): string {
	const words = name
		.toUpperCase()
		.replace(/[^A-Z0-9 ]/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
	let k = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 4);
	k = k.replace(/^[0-9]+/, '').slice(0, 10);
	if (k.length < 2) k = (k + (words[0] ?? '').slice(1, 3)).replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 10);
	if (!k) return '';
	if (k.length < 2) k = (k + 'X').slice(0, 2);
	return k;
}

export const KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;

/** A tiny matcher for custom filter queries like `type = Bug AND priority in (High, Highest)`. */
export function compileMiniQuery(query: string, space: Pick<SpaceDetail, 'statuses' | 'priorities'>, me?: string): (item: Item) => boolean {
	const clauses = query.split(/\s+AND\s+/i).map((c) => c.trim()).filter(Boolean);
	const tests = clauses.map((c) => {
		const m = /^(\w+)\s*(=|!=|in|not in)\s*(.+)$/i.exec(c);
		if (!m) return () => true;
		const field = m[1]!.toLowerCase();
		const op = m[2]!.toLowerCase();
		const raw = m[3]!.trim().replace(/^\(|\)$/g, '');
		const vals = raw.split(',').map((v) => v.trim().replace(/^"|"$/g, '').toLowerCase());
		const get = (it: Item): string[] => {
			switch (field) {
				case 'type':
					return [it.type?.toLowerCase() ?? 'none'];
				case 'priority':
					return [space.priorities.find((p) => p.id === it.priorityId)?.name.toLowerCase() ?? 'none'];
				case 'status':
					return [space.statuses.find((p) => p.id === it.statusId)?.name.toLowerCase() ?? 'none'];
				case 'assignee':
					return it.assignees.length ? it.assignees.map((a) => a.login.toLowerCase()) : ['none'];
				case 'label':
				case 'labels':
					return it.labels.map((l) => l.name.toLowerCase());
				default:
					return [];
			}
		};
		const want = vals.map((v) => (v === 'currentuser()' && me ? me.toLowerCase() : v));
		const neg = op.startsWith('not') || op === '!=';
		return (it: Item) => {
			const has = get(it).some((v) => want.includes(v));
			return neg ? !has : has;
		};
	});
	return (it) => tests.every((t) => t(it));
}
