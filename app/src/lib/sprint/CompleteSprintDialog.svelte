<!-- S11: complete a sprint. Counts, where open work goes, progress while items move. -->
<script lang="ts">
	import type { Item, SpaceDetail, Sprint } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { runBatch, type BatchProgress } from '#lib/batch.js';
	import { errorText, toast } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { afterSprintChange } from './refresh';

	let { open = $bindable(false), sid, space, sprint, items }: { open?: boolean; sid: string; space: SpaceDetail; sprint: Sprint; items: Item[] } = $props();
	const qc = useQueryClient();
	const inSprint = $derived(items.filter((i) => i.sprintId === sprint.id));
	const doneCount = $derived(inSprint.filter((i) => i.state === 'CLOSED').length);
	const openCount = $derived(inSprint.length - doneCount);
	const future = $derived(space.sprints.filter((s) => s.state === 'future'));
	let dest = $state('backlog');
	let progress = $state<BatchProgress | null>(null);
	let busy = $state(false);
	let error = $state('');
	$effect(() => {
		if (open) error = '';
	});

	async function complete() {
		busy = true;
		error = '';
		try {
			// REV-02: while an answer has a cursor the scan is not finished (the sprint stays active): move this
			// chunk, then ask again with the cursor and the same target (never 'new' again, or a second sprint is made).
			let r = await api('POST /spaces/:sid/sprints/:spid/complete', { params: { sid, spid: sprint.id }, body: { destination: dest } });
			let failed = 0;
			for (let i = 0; i < 200; i++) {
				if (r.openItemIds.length) {
					const target = r.target;
					const res = await runBatch(
						sid,
						r.openItemIds.map((id) => ({ op: 'field' as const, itemId: id, write: { field: 'sprint' as const, value: target } })),
						(p) => (progress = p)
					);
					failed += res.failed;
				}
				if (!r.cursor) break;
				r = await api('POST /spaces/:sid/sprints/:spid/complete', {
					params: { sid, spid: sprint.id },
					body: { destination: r.target ?? 'backlog', cursor: r.cursor }
				});
			}
			if (failed) toast(`${failed} items could not be moved. Move them from the backlog.`, 'error');
			error = '';
			await afterSprintChange(qc, sid, { sprint: r.sprint });
			toast(`${sprint.title} completed`, 'success');
			open = false;
		} catch (e) {
			// The server's reason stays in the dialog (which stays open); items already moved stay moved.
			error = errorText(e);
			await afterSprintChange(qc, sid).catch(() => {});
		} finally {
			busy = false;
			progress = null;
		}
	}
</script>

<Modal bind:open title={`Complete ${sprint.title}`}>
	<div class="flex flex-col gap-4">
		<p>This sprint has <strong>{doneCount}</strong> done {doneCount === 1 ? 'item' : 'items'} and <strong>{openCount}</strong> open {openCount === 1 ? 'item' : 'items'}.</p>
		{#if openCount > 0}
			<label>
				<span class="field-label">Move open items to</span>
				<select class="input" bind:value={dest} disabled={busy}>
					<option value="backlog">Backlog</option>
					{#each future as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
					<option value="new">A new sprint</option>
				</select>
			</label>
		{/if}
		{#if progress}
			<div aria-live="polite">
				<div class="mb-1 text-sm">{progress.waiting ? `GitHub asked us to slow down, waiting ${progress.waiting} s…` : `Moving items: ${progress.done} of ${progress.total}`}</div>
				<div class="h-2 overflow-hidden rounded-pill bg-sunken" role="progressbar" aria-valuemin="0" aria-valuemax={progress.total} aria-valuenow={progress.done}>
					<div class="h-full bg-accent transition-all motion-base" style="width:{(progress.done / Math.max(1, progress.total)) * 100}%"></div>
				</div>
			</div>
		{/if}
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
	</div>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (open = false)} disabled={busy}>Cancel</button>
		<button class="btn btn-primary" onclick={complete} disabled={busy}>{busy ? 'Completing…' : 'Complete sprint'}</button>
	{/snippet}
</Modal>
