<!-- S13 as a full page: /s/[key]/item/[n] (n is the number, or repo-number in multi-repo spaces). -->
<script lang="ts">
	import { page } from '$app/state';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import ItemView from '$lib/item/ItemView.svelte';

	const ctx = getSpaceCtx();
	const n = $derived(page.params.n ?? '');
	const item = $derived(
		(ctx.items ?? []).find((i) => {
			if (String(i.number) === n) return true;
			const repo = i.repoName.split('/')[1];
			return `${repo}-${i.number}` === n;
		})
	);
</script>

<svelte:head><title>{item ? `${item.key} ${item.title}` : 'Work item'} · boardapp</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
	<nav class="px-5 pt-3 text-sm text-muted" aria-label="Breadcrumb">
		<a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/backlog`} class="hover:underline">{ctx.space?.name}</a>
	</nav>
	{#if ctx.itemsLoading}
		<div class="flex flex-col gap-3 p-6"><div class="skeleton h-8 w-1/2"></div><div class="skeleton h-40"></div></div>
	{:else if !item || !ctx.sid}
		<div class="p-6">
			<h1 class="mb-2 text-lg">Work item not found</h1>
			<p class="mb-4 text-muted">{ctx.key}-{n} does not exist in this space, or it was deleted.</p>
			<a class="btn btn-primary" href={`/s/${ctx.key}/backlog`}>Back to the backlog</a>
		</div>
	{:else}
		{#key item.id}
			<div class="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
				<ItemView sid={ctx.sid} iid={item.id} preview={item} mode="page" />
			</div>
		{/key}
	{/if}
</div>
