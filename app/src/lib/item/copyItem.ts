import type { FieldWrite, Item, ItemDetail } from '@boardapp/shared';
import { parseWebLinks, withWebLinks, type RelLink } from './webLinks';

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

/* ---------- Clone with options (row 190) ---------- */

/** What the Clone dialog lets people choose. The copy always takes type, description, labels, people and fields. */
export interface CloneOptions {
	title: string;
	attachments: boolean;
	children: boolean;
	links: boolean;
	comments: boolean;
	sprint: boolean;
}

export const cloneDefaults = (title: string): CloneOptions => ({ title: `${title} (copy)`, attachments: false, children: false, links: false, comments: false, sprint: true });

/** The copy's parts: everything, with the sprint only when asked. */
export function cloneParts(o: Pick<CloneOptions, 'sprint'>): CopyParts {
	return { ...ALL_PARTS, sprint: o.sprint ? 'same' : null };
}

/** A copied comment: who wrote it and when, with mentions defused so nobody is notified again. */
export function copiedComment(c: { author: { login: string } | null; createdAt: string; body: string }, fromKey: string): string {
	const body = c.body.replace(/^\s*<!-- boardapp:reply \S+ -->\s*\n?/, '').replace(/(^|[^\w`])@(?=[A-Za-z0-9])/g, '$1@<!-- -->');
	return `_Copied from ${fromKey}: comment by ${c.author?.login ?? 'someone'} on ${c.createdAt.slice(0, 10)}_\n\n${body}`;
}

/** Links the copy takes over: blocking links both ways and the marker links, except the source's own clone links. */
export function cloneLinks(d: { blockedBy: { id: string }[]; blocking: { id: string }[] }, rels: RelLink[]) {
	return {
		blockedBy: d.blockedBy.map((r) => r.id),
		blocking: d.blocking.map((r) => r.id),
		rels: rels.filter((r) => r.kind !== 'clones' && r.kind !== 'is cloned by')
	};
}

/** `afterItemId` for ranking an item to the top (null) or the bottom (after the last other item) of the space order. */
export function rankTarget(items: Item[], id: string, where: 'top' | 'bottom'): string | null {
	if (where === 'top') return null;
	const others = items.filter((x) => x.id !== id).sort((a, b) => a.position - b.position);
	return others.at(-1)?.id ?? null;
}
