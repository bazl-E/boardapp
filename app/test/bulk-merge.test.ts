import { describe, expect, it } from 'vitest';
import type { ItemRef, MergeEntry, MergePlan, MergeResponse } from '@boardapp/shared';
import { entryLines, planSummary, runMergeSteps } from '../src/lib/backlog/merge';

const ref = (n: number): ItemRef => ({ id: `I_${n}`, key: `APP-${n}`, number: n, repoName: 'app', title: `Item ${n}`, state: 'OPEN' });
const entry = (n: number, o: Partial<MergeEntry> = {}): MergeEntry => ({
	item: ref(n),
	url: `u${n}`,
	description: false,
	labels: [],
	assignees: [],
	children: [],
	blockedBy: [],
	blocking: [],
	relates: [],
	rels: [],
	webLinks: 0,
	...o
});
const plan = (items: MergeEntry[]): MergePlan => ({ keep: ref(1), items, labels: [], assignees: [], notes: [] });

describe('runMergeSteps', () => {
	it('sends step 0, then every next step until null, collecting refused changes', async () => {
		const sent: number[] = [];
		const p = plan([entry(2), entry(3)]);
		const progress: string[] = [];
		const res = await runMergeSteps(
			async (step): Promise<MergeResponse> => {
				sent.push(step);
				return { plan: p, steps: 4, next: step < 3 ? step + 1 : null, ...(step === 2 ? { failed: ['no access'] } : {}), ...(step === 3 ? { item: { id: 'I_1' } as never } : {}) };
			},
			(d, t) => progress.push(`${d}/${t}`)
		);
		expect(sent).toEqual([0, 1, 2, 3]);
		expect(progress).toEqual(['1/4', '2/4', '3/4', '4/4']);
		expect(res.failed).toEqual(['no access']);
		expect(res.item?.id).toBe('I_1');
	});

	it('stops on a failed request and never loops on a step that does not advance', async () => {
		await expect(runMergeSteps(async () => { throw new Error('rate limited'); })).rejects.toThrow('rate limited');
		const p = plan([entry(2)]);
		await expect(runMergeSteps(async () => ({ plan: p, steps: 3, next: 0 }))).rejects.toThrow(/next step/);
	});
});

describe('merge confirm text', () => {
	it('lists every change of a merged item and sums up the plan', () => {
		const e = entry(2, {
			description: true,
			labels: ['backend'],
			assignees: ['bob'],
			children: [ref(5)],
			blockedBy: [ref(6)],
			blocking: [ref(7)],
			relates: [ref(8)],
			rels: [{ kind: 'clones', id: 'I_9', key: 'APP-9' }],
			webLinks: 2
		});
		expect(entryLines(e)).toEqual([
			'Description appended under its own heading',
			'Labels added: backend',
			'Assignees added: bob',
			'Sub-items moved: APP-5',
			'"Is blocked by" links moved: APP-6',
			'"Blocks" links moved: APP-7',
			'"Relates to" links moved: APP-8',
			'"Clones" links moved: APP-9',
			'2 web links copied'
		]);
		expect(entryLines(entry(3))).toEqual(['No description to append']);
		expect(planSummary(plan([e, entry(3)]))).toBe('2 items merge into APP-1 and close as duplicates of it; 1 sub-item moves; 6 links move.');
	});
});
