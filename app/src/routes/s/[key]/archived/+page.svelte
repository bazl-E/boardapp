<!-- Archived items tab (optional, added in Space settings > Details > Tabs): every archived item of the space, with Restore. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { timeAgo } from '#lib/board.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import { Archive } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const q = createQuery(() => ({
		queryKey: ['archived', ctx.sid ?? ''],
		queryFn: () => api('GET /spaces/:sid/archived', { params: { sid: ctx.sid! } }),
		enabled: !!ctx.sid
	}));
	let text = $state('');
	const shown = $derived((q.data?.items ?? []).filter((it) => !text.trim() || `${it.key} ${it.title}`.toLowerCase().includes(text.trim().toLowerCase())));
	let busy = $state('');

	async function restore(it: Item) {
		busy = it.id;
		try {
			await api('DELETE /items/:iid/archive', { params: { iid: it.id }, query: { sid: ctx.sid! } });
			toast(`${it.key} restored`);
			await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: qk.items(ctx.sid!) })]);
		} catch (e) {
			toastError(e, 'Could not restore');
		} finally {
			busy = '';
		}
	}
</script>

<svelte:head><title>Archived items · {ctx.space?.name ?? ctx.key} · boardapp</title></svelte:head>

<main class="min-h-0 flex-1 overflow-auto p-6 max-sm:p-3">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Archived items</h1>
		<input class="input ml-auto w-64 max-sm:w-full" type="search" placeholder="Search archived items" aria-label="Search archived items" bind:value={text} />
	</div>
	{#if q.isPending}
		<div class="skeleton h-24 w-full rounded-md"></div>
	{:else if q.isError}
		<p class="rounded-md border border-line p-4 text-sm" role="alert">Could not load archived items. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if !q.data.items.length}
		<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line p-8 text-center text-muted">
			<Archive size={28} aria-hidden="true" />
			<p>Nothing is archived in this space. Archived items leave the board and backlog and show up here.</p>
		</div>
	{:else}
		<ul class="divide-y divide-line rounded-md border border-line" aria-label="Archived items">
			{#each shown as it (it.id)}
				<li class="flex items-center gap-3 px-4 py-2">
					<TypeIcon type={it.type} label={false} />
					<span class="w-24 shrink-0 font-mono text-xs text-muted">{it.key}</span>
					<span class="min-w-0 flex-1 truncate">{it.title}</span>
					<span class="text-xs text-muted max-sm:hidden">{timeAgo(it.updatedAt)}</span>
					{#if ctx.canWrite}
						<button class="btn btn-subtle h-7" disabled={busy === it.id} aria-label={`Restore ${it.key}`} onclick={() => restore(it)}>Restore</button>
					{/if}
				</li>
			{:else}
				<li class="px-4 py-3 text-sm text-muted">No archived item matches.</li>
			{/each}
		</ul>
	{/if}
</main>
