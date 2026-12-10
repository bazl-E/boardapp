import { z } from 'zod';
import { ItemRef, Item } from './domain';
import { parseRelLinks, parseWebLinks, REL_KINDS, stripWebLinks, withWebLinks, type RelKind, type RelLink } from './webLinks';

/**
 * Bulk merge (live recon row 110): several items become one. The kept item gets the others' descriptions
 * (each under a heading with its key), their labels and assignees, their sub-items and their links
 * (blocks, is blocked by, relates, clones, causes, duplicates); the others are closed as duplicates of it.
 *
 * The Worker and the mock run it in steps (one request each, under GitHub's 50-subrequest limit per request):
 * step 0 updates the kept item, steps 1..n handle one merged item each, the last step comments on the kept item.
 * Every step re-reads GitHub and plans again, so a repeated step does not add things twice.
 */

/** At most this many items merged into one (each one is a step of its own). */
export const MAX_MERGE = 10;

export const MergeRel = z.object({ kind: z.enum(REL_KINDS as [RelKind, ...RelKind[]]), id: z.string(), key: z.string() });

/** What one merged item brings to the kept one. */
export const MergeEntry = z.object({
	item: ItemRef,
	url: z.string(),
	/** It has a description (appended under a heading with its key). */
	description: z.boolean(),
	/** Labels and assignees the kept item does not have yet. */
	labels: z.array(z.string()),
	assignees: z.array(z.string()),
	children: z.array(ItemRef),
	blockedBy: z.array(ItemRef),
	blocking: z.array(ItemRef),
	relates: z.array(ItemRef),
	rels: z.array(MergeRel),
	webLinks: z.number().int()
});
export type MergeEntry = z.infer<typeof MergeEntry>;

export const MergePlan = z.object({
	keep: ItemRef,
	items: z.array(MergeEntry),
	/** Everything the kept item gains (union over the merged items). */
	labels: z.array(z.string()),
	assignees: z.array(z.string()),
	/** Things that stay as they are, in words (for example the kept item's own parent being merged). */
	notes: z.array(z.string())
});
export type MergePlan = z.infer<typeof MergePlan>;

export const MergeBody = z.object({
	keepId: z.string().min(1),
	mergeIds: z.array(z.string().min(1)).min(1).max(MAX_MERGE),
	/** Plan only: nothing changes (the confirm dialog shows it). */
	dryRun: z.boolean().optional(),
	/** The step to run (0 first); the response says which comes next. */
	step: z.number().int().min(0).optional()
});
export type MergeBody = z.infer<typeof MergeBody>;

export const MergeResponse = z.object({
	plan: MergePlan,
	/** Number of steps the whole merge takes (merged items + 2). */
	steps: z.number().int(),
	/** The step to send next, null when the merge is complete. */
	next: z.number().int().nullable(),
	/** The kept item after the step, when the server read it back. */
	item: Item.optional(),
	/** Changes GitHub refused in this step (the rest went through). */
	failed: z.array(z.string()).optional()
});
export type MergeResponse = z.infer<typeof MergeResponse>;

export const mergeRouteShapes = {
	'POST /spaces/:sid/merge': {
		params: z.object({ sid: z.string() }),
		query: z.object({}).strict(),
		body: MergeBody,
		response: MergeResponse
	}
};

/** One item as the planner sees it (the Worker builds it from GitHub, the mock from its state). */
export interface MergeSource {
	ref: ItemRef;
	url: string;
	body: string;
	labels: string[];
	assignees: string[];
	parentId: string | null;
	children: ItemRef[];
	blockedBy: ItemRef[];
	blocking: ItemRef[];
	/** Related items (mentions on GitHub). */
	relates: ItemRef[];
}

export const mergeSteps = (n: number) => n + 2;

/** Which merged item a step handles (index into mergeIds), or the keep / summary step. */
export function stepKind(step: number, n: number): { kind: 'keep' } | { kind: 'item'; index: number } | { kind: 'summary' } {
	if (step === 0) return { kind: 'keep' };
	if (step <= n) return { kind: 'item', index: step - 1 };
	return { kind: 'summary' };
}

/** Type labels hold the work type: the kept item keeps its own. */
const isTypeLabel = (n: string) => n.toLowerCase().startsWith('type:');

export function planMerge(keep: MergeSource, others: MergeSource[]): MergePlan {
	const ids = new Set([keep.ref.id, ...others.map((o) => o.ref.id)]);
	const outside = (r: { id: string }) => !ids.has(r.id);
	const haveLabels = new Set(keep.labels.map((l) => l.toLowerCase()));
	const haveAssignees = new Set(keep.assignees.map((a) => a.toLowerCase()));
	const keepUrls = new Set(parseWebLinks(keep.body).map((l) => l.url));
	const labels: string[] = [];
	const assignees: string[] = [];
	const notes: string[] = [];
	const items = others.map((o): MergeEntry => {
		const newLabels = o.labels.filter((l) => !isTypeLabel(l) && !haveLabels.has(l.toLowerCase()));
		const newAssignees = o.assignees.filter((a) => !haveAssignees.has(a.toLowerCase()));
		for (const l of newLabels) if (!labels.some((x) => x.toLowerCase() === l.toLowerCase())) labels.push(l);
		for (const a of newAssignees) if (!assignees.some((x) => x.toLowerCase() === a.toLowerCase())) assignees.push(a);
		if (keep.parentId === o.ref.id) notes.push(`${o.ref.key} stays the parent of ${keep.ref.key} (an item cannot be its own sub-item).`);
		return {
			item: o.ref,
			url: o.url,
			description: stripWebLinks(o.body).trim().length > 0,
			labels: newLabels,
			assignees: newAssignees,
			children: o.children.filter(outside),
			blockedBy: o.blockedBy.filter(outside),
			blocking: o.blocking.filter(outside),
			relates: dedupe(o.relates.filter(outside)),
			rels: parseRelLinks(o.body).filter(outside),
			webLinks: parseWebLinks(o.body).filter((l) => !keepUrls.has(l.url)).length
		};
	});
	return { keep: keep.ref, items, labels, assignees, notes };
}

function dedupe<T extends { id: string }>(list: T[]): T[] {
	return list.filter((x, i) => list.findIndex((y) => y.id === x.id) === i);
}

/** The hidden marker that says an item's description was already appended (so a repeated step skips it). */
export const mergedMarker = (id: string) => `<!-- boardapp:merged ${id} -->`;

/**
 * The kept item's new body: its description, then each merged item's description under a heading with its key,
 * then one links block with every web link and clones / causes link (no duplicates, none pointing at a merged item).
 */
export function mergedBody(keep: MergeSource, others: MergeSource[]): string {
	const ids = new Set([keep.ref.id, ...others.map((o) => o.ref.id)]);
	let desc = stripWebLinks(keep.body);
	const links = parseWebLinks(keep.body);
	const rels: RelLink[] = parseRelLinks(keep.body).filter((r) => !ids.has(r.id));
	for (const o of others) {
		for (const l of parseWebLinks(o.body)) if (!links.some((x) => x.url === l.url)) links.push(l);
		for (const r of parseRelLinks(o.body)) if (!ids.has(r.id) && !rels.some((x) => x.kind === r.kind && x.id === r.id)) rels.push(r);
		const mark = mergedMarker(o.ref.id);
		if (desc.includes(mark)) continue;
		const text = stripWebLinks(o.body).trim();
		const title = o.ref.title.replace(/\s+/g, ' ').trim();
		desc += `${desc ? '\n\n' : ''}${mark}\n### Merged from ${o.ref.key}: ${title}\n\n${text || '_No description._'}`;
	}
	return withWebLinks(desc, links, rels);
}

/** Another item's body with its links to `fromId` pointing at `to` instead (the other side of a moved link). */
export function retargetRels(body: string, fromId: string, to: { id: string; key: string }): string {
	const rels = parseRelLinks(body);
	if (!rels.some((r) => r.id === fromId)) return body;
	const out: RelLink[] = [];
	for (const r of rels) {
		const n = r.id === fromId ? { kind: r.kind, id: to.id, key: to.key } : r;
		if (!out.some((x) => x.kind === n.kind && x.id === n.id)) out.push(n);
	}
	return withWebLinks(body, parseWebLinks(body), out);
}

/** A merged item's body without its clones and causes links (they moved to the kept item). */
export function withoutRels(body: string): string {
	return parseRelLinks(body).length ? withWebLinks(body, parseWebLinks(body), []) : body;
}

/** The comment on each merged item before it closes. */
export function duplicateComment(keep: { key: string }, keepUrl: string): string {
	return `Closed as a duplicate of ${keep.key} (${keepUrl}). Its description, labels, assignees, sub-items and links were merged there.`;
}

/** The one comment on the kept item listing what was merged. */
export function summaryComment(merged: { key: string; url: string; title: string }[]): string {
	const lines = merged.map((m) => `- ${m.key} (${m.url}): ${m.title.replace(/\s+/g, ' ').trim()}`);
	return [
		`Merged ${merged.length} ${merged.length === 1 ? 'item' : 'items'} into this one:`,
		'',
		...lines,
		'',
		'Their descriptions (each under its own heading), labels and assignees were added here, their sub-items and links (blocks, is blocked by, relates, clones, causes) moved here, and they were closed as duplicates of this item.'
	].join('\n');
}

/** Counts for a confirm dialog line ("2 sub-items, 3 links"). */
export function entryCounts(e: MergeEntry): { children: number; links: number } {
	return { children: e.children.length, links: e.blockedBy.length + e.blocking.length + e.relates.length + e.rels.length + e.webLinks };
}
