// History tab (row 90) and Activity order (row 89): the item's timeline as rows with old and new values,
// merged with the status changes, plus the per-person newest / oldest first choice.
import type { ItemDetail, ItemHistoryEvent, User } from '@boardapp/shared';

export interface HistoryRow {
	at: string;
	actor: User | null;
	/** 'status' rows show status lozenges; the others show plain text values. */
	kind: 'status' | ItemHistoryEvent['kind'];
	/** The field that changed, as people read it (Assignee, Labels, Summary...). */
	field: string;
	from: string | null;
	to: string | null;
}

const RESOLUTION: Record<string, string> = { COMPLETED: 'Done', NOT_PLANNED: "Won't do", DUPLICATE: 'Duplicate' };

/** Which field a label stands for: the app keeps flags, work types, components and affects versions in labels. */
export function labelField(name: string): { field: string; value: string } {
	const l = name.toLowerCase();
	if (l === 'flagged') return { field: 'Flag', value: 'Flagged' };
	if (l.startsWith('type:')) return { field: 'Work type', value: name.slice(5) };
	if (l.startsWith('component:')) return { field: 'Components', value: name.slice(10) };
	if (l.startsWith('affects:')) return { field: 'Affects versions', value: name.slice(8) };
	return { field: 'Labels', value: name };
}

/** One timeline event as a History row. */
export function eventRow(e: ItemHistoryEvent): HistoryRow {
	const base = { at: e.at, actor: e.actor, kind: e.kind, from: e.from, to: e.to };
	switch (e.kind) {
		case 'assigned':
		case 'unassigned':
			return { ...base, field: 'Assignee' };
		case 'labeled':
		case 'unlabeled': {
			const f = labelField(e.from ?? e.to ?? '');
			return { ...base, field: f.field, from: e.from === null ? null : labelField(e.from).value, to: e.to === null ? null : labelField(e.to).value };
		}
		case 'renamed':
			return { ...base, field: 'Summary' };
		case 'milestoned':
		case 'demilestoned':
			return { ...base, field: 'Fix versions' };
		case 'closed':
			return { ...base, field: 'Resolution', from: null, to: RESOLUTION[e.to ?? ''] ?? 'Done' };
		case 'reopened':
			return { ...base, field: 'Resolution', from: 'Resolved', to: null };
		case 'parentAdded':
		case 'parentRemoved':
			return { ...base, field: 'Parent' };
		case 'field':
			// A Project field change the app recorded (priority, points, sprint, dates, estimate, custom fields).
			return { ...base, field: e.field ?? 'Field' };
	}
}

/** Status changes and the other events as History rows, oldest first. `statusName` turns an option id into its name. */
export function historyRows(d: Pick<ItemDetail, 'timeline'> & { events?: ItemHistoryEvent[] }, statusName: (v: string | null) => string): HistoryRow[] {
	const rows: HistoryRow[] = [
		...d.timeline.map((t): HistoryRow => ({ at: t.at, actor: t.actor, kind: 'status', field: 'Status', from: t.from === null ? null : statusName(t.from), to: t.to === null ? null : statusName(t.to) })),
		...(d.events ?? []).map(eventRow)
	];
	return sortByTime(rows, 'oldest');
}

/** The value as shown in a History row: empty values read "None". */
export const shown = (v: string | null) => (v === null || v === '' ? 'None' : v);

/** A short sentence for screen readers and exports: "alex changed Assignee from None to sam". */
export function rowText(r: HistoryRow): string {
	return `${r.actor?.login ?? 'Someone'} changed ${r.field} from ${shown(r.from)} to ${shown(r.to)}`;
}

/* ---------- Activity order (row 89) ---------- */

export type ActivityOrder = 'newest' | 'oldest';

/** The Activity tabs (row 89 and the Work log of row 91). */
export type ActivityTab = 'all' | 'comments' | 'history' | 'worklog';

/** Stable sort by `at` (ISO times compare as text); equal times keep their order. */
export function sortByTime<T extends { at: string }>(list: T[], order: ActivityOrder): T[] {
	const out = list.map((x, i) => ({ x, i }));
	out.sort((a, b) => (order === 'oldest' ? a.x.at.localeCompare(b.x.at) : b.x.at.localeCompare(a.x.at)) || a.i - b.i);
	return out.map((o) => o.x);
}

/** localStorage key of the Activity order, per person. */
export const activityOrderKey = (login: string) => `boardapp:activity-order:${login || 'anon'}`;

/** A stored order, or newest first. */
export function loadOrder(raw: string | null | undefined): ActivityOrder {
	return raw === 'oldest' ? 'oldest' : 'newest';
}
