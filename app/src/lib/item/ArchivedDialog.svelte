<!-- Archived work items of a space (hidden from board and backlog), with Restore. -->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { Item } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';

	let { open = $bindable(false), sid }: { open?: boolean; sid: string } = $props();
	const qc = useQueryClient();
	const q = createQuery(() => ({ queryKey: ['archived', sid], queryFn: () => api('GET /spaces/:sid/archived', { params: { sid } }), enabled: open }));
	let busy = $state('');

	async function restore(it: Item) {
		busy = it.id;
		try {
			await api('DELETE /items/:iid/archive', { params: { iid: it.id }, query: { sid } });
			toast(`${it.key} restored`);
			await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: qk.items(sid) })]);
		} catch (e) {
			toastError(e, 'Could not restore');
		} finally {
			busy = '';
		}
	}
</script>

<Modal bind:open title="Archived work items" width="max-w-xl">
	{#if q.isPending}
		<div class="skeleton h-8"></div>
	{:else if q.isError}
		<p class="text-sm text-danger-text">Could not load archived items. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if !q.data.items.length}
		<p class="text-sm text-muted">Nothing is archived in this space.</p>
	{:else}
		<ul class="flex flex-col divide-y divide-line" aria-label="Archived items">
			{#each q.data.items as it (it.id)}
				<li class="flex items-center gap-2 py-1.5">
					<TypeIcon type={it.type} label={false} />
					<ItemKey itemKey={it.key} />
					<span class="min-w-0 flex-1 truncate text-sm">{it.title}</span>
					<button class="btn btn-subtle h-7" disabled={busy === it.id} aria-label={`Restore ${it.key}`} onclick={() => restore(it)}>Restore</button>
				</li>
			{/each}
		</ul>
	{/if}
</Modal>
