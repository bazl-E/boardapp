// Card layout (inventory 44): extra fields on cards and a colour stripe by type, priority, assignee or query.
import type { Board, CustomField, Item, SpaceDetail } from '@boardapp/shared';

/** Card field id for a GitHub Project custom field (`Item.custom`). */
export const customCardId = (fid: string) => `custom:${fid}`;

/** A custom field value as card text: option and iteration ids become their names. */
export function customValue(f: CustomField | undefined, v: string | number | undefined): string {
	if (v == null || v === '') return '';
	if (f?.dataType === 'SINGLE_SELECT') return f.options?.find((o) => o.id === v)?.name ?? '';
	if (f?.dataType === 'ITERATION') return f.iterations?.find((i) => i.id === v)?.title ?? '';
	return String(v);
}

export const CARD_FIELDS: { id: string; label: string }[] = [
	{ id: 'status', label: 'Status' },
	{ id: 'sprint', label: 'Sprint' },
	{ id: 'fixVersion', label: 'Fix version' },
	{ id: 'components', label: 'Components' },
	{ id: 'reporter', label: 'Reporter' },
	{ id: 'updated', label: 'Updated' }
];

export const COLOR_BY: { id: Board['card']['colorBy']; label: string }[] = [
	{ id: 'none', label: 'No colours' },
	{ id: 'type', label: 'Work type' },
	{ id: 'priority', label: 'Priority' },
	{ id: 'assignee', label: 'Assignee' },
	{ id: 'query', label: 'Queries' }
];

/** Our own stripe colours, readable on light and dark cards. */
export const PALETTE = ['#7c5cff', '#0e9f6e', '#e8590c', '#1c7ed6', '#d6336c', '#f59f00', '#0ca678', '#5c7cfa'];

const TYPE_COLORS: Record<string, string> = { Epic: '#7c5cff', Story: '#0e9f6e', Task: '#1c7ed6', Bug: '#e03131', Subtask: '#5c7cfa' };

function hash(s: string): number {
	let h = 0;
	for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
	return Math.abs(h);
}

/** Extra field lines for a card, in the order the board lists them; empty values are left out. */
export function cardExtras(
	item: Item,
	fields: string[],
	space: Pick<SpaceDetail, 'statuses' | 'sprints'>,
	customFields: CustomField[] = []
): { id: string; label: string; value: string }[] {
	const out: { id: string; label: string; value: string }[] = [];
	for (const id of fields) {
		if (id.startsWith('custom:')) {
			const f = customFields.find((c) => c.id === id.slice(7));
			const value = f ? customValue(f, item.custom?.[f.id]) : '';
			if (value) out.push({ id, label: f!.name, value });
			continue;
		}
		const label = CARD_FIELDS.find((f) => f.id === id)?.label ?? id;
		let value = '';
		if (id === 'status') value = space.statuses.find((s) => s.id === item.statusId)?.name ?? '';
		else if (id === 'sprint') value = space.sprints.find((s) => s.id === item.sprintId)?.title ?? '';
		else if (id === 'fixVersion') value = item.milestone ?? '';
		else if (id === 'components') value = item.labels.filter((l) => l.name.startsWith('component:')).map((l) => l.name.slice(10)).join(', ');
		else if (id === 'reporter') value = item.author?.login ?? '';
		else if (id === 'updated') value = item.updatedAt.slice(0, 10);
		if (value) out.push({ id, label, value });
	}
	return out;
}

/** The stripe colour for a card, or null. `queries` are the board's colour queries compiled to predicates. */
export function cardColor(
	item: Item,
	card: Pick<Board['card'], 'colorBy'>,
	space: Pick<SpaceDetail, 'priorities'>,
	queries: { match: (i: Item) => boolean; color: string }[] = []
): string | null {
	switch (card.colorBy) {
		case 'type':
			return item.type ? (TYPE_COLORS[item.type] ?? PALETTE[hash(item.type) % PALETTE.length]!) : null;
		case 'priority': {
			const i = space.priorities.findIndex((p) => p.id === item.priorityId);
			return i < 0 ? null : (['#e03131', '#e8590c', '#f59f00', '#1c7ed6', '#868e96'][i] ?? '#868e96');
		}
		case 'assignee':
			return item.assignees[0] ? PALETTE[hash(item.assignees[0].login) % PALETTE.length]! : null;
		case 'query':
			return queries.find((q) => q.match(item))?.color ?? null;
		default:
			return null;
	}
}
