import type { Item, MergeEntry, MergePlan, MergeResponse } from '@boardapp/shared';
import { entryCounts } from '@boardapp/shared';

/**
 * Runs a bulk merge step by step (one request each, like the bulk batch: every request stays under GitHub's
 * subrequest limit). Starts at step 0 and follows `next` until it is null. A failed request stops the merge
 * and throws; changes GitHub refused inside a step are collected in `failed`.
 */
export async function runMergeSteps(
	send: (step: number) => Promise<MergeResponse>,
	onProgress: (done: number, total: number) => void = () => {}
): Promise<{ failed: string[]; item?: Item; steps: number }> {
	const failed: string[] = [];
	let item: Item | undefined;
	let step: number | null = 0;
	let total = 1;
	let done = 0;
	// A step can never repeat: the server answers with a later step or null.
	while (step !== null) {
		const res: MergeResponse = await send(step);
		total = res.steps;
		done++;
		onProgress(done, total);
		if (res.failed?.length) failed.push(...res.failed);
		if (res.item) item = res.item;
		if (res.next !== null && res.next <= step) throw new Error('The merge did not move to the next step');
		step = res.next;
	}
	return { failed, item, steps: total };
}

/** One line per kind of change a merged item brings, for the confirm dialog. */
export function entryLines(e: MergeEntry): string[] {
	const keys = (list: { key: string }[]) => list.map((r) => r.key).join(', ');
	const out: string[] = [];
	out.push(e.description ? 'Description appended under its own heading' : 'No description to append');
	if (e.labels.length) out.push(`Labels added: ${e.labels.join(', ')}`);
	if (e.assignees.length) out.push(`Assignees added: ${e.assignees.join(', ')}`);
	if (e.children.length) out.push(`Sub-items moved: ${keys(e.children)}`);
	if (e.blockedBy.length) out.push(`"Is blocked by" links moved: ${keys(e.blockedBy)}`);
	if (e.blocking.length) out.push(`"Blocks" links moved: ${keys(e.blocking)}`);
	if (e.relates.length) out.push(`"Relates to" links moved: ${keys(e.relates)}`);
	for (const kind of ['clones', 'is cloned by', 'causes', 'is caused by'] as const) {
		const r = e.rels.filter((x) => x.kind === kind);
		if (r.length) out.push(`"${kind[0]!.toUpperCase()}${kind.slice(1)}" links moved: ${keys(r)}`);
	}
	if (e.webLinks) out.push(`${e.webLinks} web ${e.webLinks === 1 ? 'link' : 'links'} copied`);
	return out;
}

/** The headline of the confirm dialog. */
export function planSummary(plan: MergePlan): string {
	const n = plan.items.length;
	const moved = plan.items.reduce((a, e) => {
		const c = entryCounts(e);
		return { children: a.children + c.children, links: a.links + c.links };
	}, { children: 0, links: 0 });
	const parts = [`${n} ${n === 1 ? 'item' : 'items'} merge into ${plan.keep.key} and close as duplicates of it`];
	if (moved.children) parts.push(`${moved.children} ${moved.children === 1 ? 'sub-item moves' : 'sub-items move'}`);
	if (moved.links) parts.push(`${moved.links} ${moved.links === 1 ? 'link moves' : 'links move'}`);
	return parts.join('; ') + '.';
}
