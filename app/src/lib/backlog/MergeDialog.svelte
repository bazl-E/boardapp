<!--
	Bulk merge (live recon row 110): pick the item to keep, review every change, then merge step by step.
	The kept item gets the others' descriptions, labels, assignees, sub-items and links; the others close as
	duplicates of it. The review is the confirm step: nothing changes before "Merge".
-->
<script lang="ts">
	import type { Item, MergePlan } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { entryLines, planSummary, runMergeSteps } from './merge';

	let {
		sid,
		items,
		open = $bindable(false),
		ondone
	}: {
		sid: string;
		/** The selected items, in list order. */
		items: Item[];
		open?: boolean;
		ondone?: () => void;
	} = $props();
	const qc = useQueryClient();

	let keepId = $state('');
	let stage = $state<'pick' | 'review' | 'running'>('pick');
	let plan = $state<MergePlan | null>(null);
	let loading = $state(false);
	let progress = $state({ done: 0, total: 0 });
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) {
			keepId = items[0]?.id ?? '';
			stage = 'pick';
			plan = null;
		}
		wasOpen = open;
	});
	const mergeIds = $derived(items.filter((i) => i.id !== keepId).map((i) => i.id));

	async function review() {
		loading = true;
		try {
			const r = await api('POST /spaces/:sid/merge', { params: { sid }, body: { keepId, mergeIds, dryRun: true } });
			plan = r.plan;
			stage = 'review';
		} catch (e) {
			toastError(e, 'Could not plan the merge');
		} finally {
			loading = false;
		}
	}

	async function merge() {
		if (!plan) return;
		const keepKey = plan.keep.key;
		stage = 'running';
		progress = { done: 0, total: plan.items.length + 2 };
		try {
			const res = await runMergeSteps(
				(step) => api('POST /spaces/:sid/merge', { params: { sid }, body: { keepId, mergeIds, step } }),
				(done, total) => (progress = { done, total })
			);
			const n = mergeIds.length;
			if (res.failed.length) toast(`Merged into ${keepKey}, but GitHub refused ${res.failed.length} ${res.failed.length === 1 ? 'change' : 'changes'}: ${res.failed[0]}`, 'error', undefined, 10000);
			else toast(`Merged ${n} ${n === 1 ? 'item' : 'items'} into ${keepKey}`, 'success');
			open = false;
			ondone?.();
		} catch (e) {
			toastError(e, 'The merge stopped part way. Open the items to see what changed');
			stage = 'review';
		} finally {
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
			for (const id of [keepId, ...mergeIds]) qc.invalidateQueries({ queryKey: qk.item(id) });
		}
	}
</script>

<Modal bind:open title={stage === 'pick' ? `Merge ${items.length} items` : 'Review the merge'} width="max-w-xl" onclose={() => (open = false)}>
	<div class="flex flex-col gap-3" data-testid="merge-dialog">
		{#if stage === 'pick'}
			<fieldset class="flex flex-col gap-1 text-sm">
				<legend class="mb-2">Pick the item to keep. The others are merged into it and closed as duplicates.</legend>
				<div class="max-h-72 overflow-auto rounded-sm border border-line">
					{#each items as it (it.id)}
						<label class="flex min-w-0 cursor-pointer items-center gap-2 border-b border-line px-2 py-1.5 last:border-b-0 hover:bg-hover">
							<input type="radio" name="merge-keep" value={it.id} checked={keepId === it.id} onchange={() => (keepId = it.id)} />
							<ItemKey itemKey={it.key} />
							<span class="truncate">{it.title}</span>
							{#if it.state === 'CLOSED'}<span class="ml-auto shrink-0 text-xs text-muted">closed</span>{/if}
						</label>
					{/each}
				</div>
			</fieldset>
			<div class="flex justify-end gap-2">
				<button class="btn btn-subtle" onclick={() => (open = false)}>Cancel</button>
				<button class="btn btn-primary" disabled={!keepId || !mergeIds.length || loading} onclick={review}>{loading ? 'Checking…' : 'Review changes'}</button>
			</div>
		{:else if plan}
			<p class="text-sm">{planSummary(plan)}</p>
			<div class="text-sm">
				<p class="font-semibold"><ItemKey itemKey={plan.keep.key} /> {plan.keep.title} (kept)</p>
				<ul class="ml-4 list-disc text-xs">
					{#if plan.labels.length}<li>Gets labels: {plan.labels.join(', ')}</li>{/if}
					{#if plan.assignees.length}<li>Gets assignees: {plan.assignees.join(', ')}</li>{/if}
					<li>Gets one comment listing what was merged</li>
				</ul>
			</div>
			<ul class="max-h-72 overflow-auto rounded-sm border border-line text-sm" aria-label="Merge changes">
				{#each plan.items as e (e.item.id)}
					<li class="flex flex-col gap-0.5 border-b border-line px-2 py-1.5 last:border-b-0">
						<span class="flex min-w-0 gap-2"><ItemKey itemKey={e.item.key} /><span class="truncate">{e.item.title}</span></span>
						<ul class="ml-4 list-disc text-xs">
							{#each entryLines(e) as line (line)}<li>{line}</li>{/each}
							<li class="text-danger-text">Closed as a duplicate of {plan.keep.key}, with a comment linking there</li>
						</ul>
					</li>
				{/each}
			</ul>
			{#each plan.notes as note (note)}<p class="text-xs text-muted">{note}</p>{/each}
			{#if stage === 'running'}
				<p class="flex items-center gap-2 text-sm" aria-live="polite">
					<span class="h-1.5 w-32 overflow-hidden rounded-pill bg-sunken"><span class="meter block h-full bg-accent" style="width:{(progress.done / Math.max(1, progress.total)) * 100}%"></span></span>
					Step {progress.done} of {progress.total}
				</p>
			{/if}
			<div class="flex justify-end gap-2">
				<button class="btn btn-subtle" disabled={stage === 'running'} onclick={() => (stage = 'pick')}>Back</button>
				<button class="btn btn-primary" disabled={stage === 'running'} onclick={merge}>Merge {plan.items.length} {plan.items.length === 1 ? 'item' : 'items'}</button>
			</div>
		{/if}
	</div>
</Modal>
