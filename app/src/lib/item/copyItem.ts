import type { FieldWrite, Item, ItemDetail } from '@boardapp/shared';
import { parseWebLinks, withWebLinks } from './webLinks';

/** Which parts of an item a copy takes along (clone takes all; split lets the user choose). */
export interface CopyParts {
	type: boolean;
	body: boolean;
	labels: boolean;
	assignees: boolean;
	priority: boolean;
	points: boolean;
	due: boolean;
	parent: boolean;
	/** Sprint id for the copy: 'same' keeps the source's, null puts it in the backlog. */
	sprint: string | null | 'same';
}

export const ALL_PARTS: CopyParts = { type: true, body: true, labels: true, assignees: true, priority: true, points: true, due: true, parent: true, sprint: 'same' };

/** The create body for a copy of `src`. The status is left to the space default (a new item). */
export function copyBody(src: Item & Partial<Pick<ItemDetail, 'body'>>, title: string, parts: CopyParts, clientRequestId: string) {
	const fields: FieldWrite[] = [];
	if (parts.priority && src.priorityId) fields.push({ field: 'priority', value: src.priorityId });
	if (parts.points && src.points !== null) fields.push({ field: 'points', value: src.points });
	if (parts.due && src.dueDate) fields.push({ field: 'due', value: src.dueDate });
	const sprint = parts.sprint === 'same' ? src.sprintId : parts.sprint;
	if (sprint) fields.push({ field: 'sprint', value: sprint });
	return {
		repo: src.repo,
		type: parts.type ? src.type : null,
		title: title.slice(0, 256),
		// Clones and causes links belong to the source item, so the copy keeps only the description and web links.
		body: parts.body ? withWebLinks(src.body ?? '', parseWebLinks(src.body ?? ''), []) : '',
		fields,
		...(parts.assignees && src.assignees.length ? { assignees: src.assignees.map((a) => a.login) } : {}),
		...(parts.labels && src.labels.length ? { labels: src.labels.map((l) => l.name) } : {}),
		...(parts.parent && src.parentId ? { parentId: src.parentId } : {}),
		clientRequestId
	};
}

/** `afterItemId` for ranking an item to the top (null) or the bottom (after the last other item) of the space order. */
export function rankTarget(items: Item[], id: string, where: 'top' | 'bottom'): string | null {
	if (where === 'top') return null;
	const others = items.filter((x) => x.id !== id).sort((a, b) => a.position - b.position);
	return others.at(-1)?.id ?? null;
}
