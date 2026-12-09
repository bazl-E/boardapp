<!-- S13 as a full page: /s/[key]/item/[n] (n is the number, or repo-number in multi-repo spaces). -->
<script lang="ts">
	import { page } from '$app/state';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import ItemView from '#lib/item/ItemView.svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const n = $derived(page.params.n ?? '');
	/** `123` or `web-123` (repo names may contain dashes). */
	const ref = $derived.by(() => {
		const m = /^(?:(.+)-)?(\d+)$/.exec(n);
		return m ? { repo: m[1], number: Number(m[2]) } : null;
	});
	// With a repo segment, match repo and number; a bare number means the default repo (REV-17).
	const cached = $derived.by(() => {
		if (!ref) return undefined;
		const all = ctx.items ?? [];
		if (ref.repo) return all.find((i) => i.number === ref.number && i.repoName.split('/')[1]?.toLowerCase() === ref.repo!.toLowerCase());
		const same = all.filter((i) => i.number === ref.number);
		return same.length > 1 ? same.find((i) => i.repo === ctx.space?.config.defaultRepo) : same[0];
	});
	// A shared link opens without waiting for the whole item list: fetch this one item by number.
	const byNumber = createQuery(() => ({
		queryKey: ['item-by-number', ctx.sid, n] as const,
		queryFn: async () => {
			const d = await api('GET /spaces/:sid/items/by-number/:n', { params: { sid: ctx.sid!, n: ref!.number }, query: ref!.repo ? { repo: ref!.repo } : {} });
			qc.setQueryData(qk.item(d.id), d);
			return d;
		},
		enabled: !!ctx.sid && !!ref && !cached,
		retry: false
	}));
	const item = $derived(cached ?? byNumber.data);
	const loading = $derived(!item && (byNumber.isPending && !!ref && !!ctx.sid ? true : false) && !byNumber.isError);
</script>

<svelte:head><title>{item ? `${item.key} ${item.title}` : 'Work item'} · boardapp</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
	{#if !item}
		<!-- Once the item loads, ItemView shows Jira's breadcrumb (space / parent / key). -->
		<nav class="px-5 pt-3 text-sm text-muted" aria-label="Breadcrumb">
			<a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/backlog`} class="hover:underline">{ctx.space?.name}</a>
		</nav>
	{/if}
	{#if loading || (!ctx.sid && !item)}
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
