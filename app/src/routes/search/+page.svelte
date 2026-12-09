<!-- Search across spaces. The query lives in ?q=. -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import { timeAgo } from '$lib/board';
	import { Search } from '@lucide/svelte';

	const q = $derived(page.url.searchParams.get('q') ?? '');
	let draft = $state('');
	$effect(() => {
		draft = q;
	});
	const res = createQuery(() => ({ queryKey: ['search', q], queryFn: () => api('GET /search', { query: { q } }), enabled: q.trim().length > 0 }));
	function submit(e: SubmitEvent) {
		e.preventDefault();
		goto(`/search?q=${encodeURIComponent(draft.trim())}`, { keepFocus: true });
	}
</script>

<svelte:head><title>{q ? `${q} · ` : ''}Search · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-3xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-4 text-xl">Search</h1>
	<form role="search" class="relative mb-6" onsubmit={submit}>
		<Search size={16} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
		<!-- svelte-ignore a11y_autofocus -->
		<input class="input h-10 pl-8 text-md" placeholder="Search by title or key, for example APP-12" aria-label="Search work items" bind:value={draft} autofocus />
	</form>
	{#if !q.trim()}
		<p class="text-muted">Type a few words from a title, or a key like APP-12.</p>
	{:else if res.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-12"></div>{/each}</div>
	{:else if res.isError}
		<p class="mb-2">Search failed. {res.error.message}</p>
		<button class="btn btn-secondary" onclick={() => res.refetch()}>Try again</button>
	{:else if res.data.results.length === 0}
		<p class="text-muted">Nothing matches “{q}”.</p>
	{:else}
		<p class="mb-2 text-sm text-muted" aria-live="polite">{res.data.results.length} results{res.data.partial ? ' (some spaces could not be searched)' : ''}</p>
		<ul class="divide-y divide-line rounded-md border border-line">
			{#each res.data.results as r (r.item.id)}
				<li>
					<a href={`/s/${r.spaceKey}/backlog?item=${r.item.number}`} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
						<TypeIcon type={r.item.type} />
						<span class="w-20 shrink-0 font-mono text-xs text-muted {r.item.state === 'CLOSED' ? 'line-through' : ''}">{r.item.key}</span>
						<span class="min-w-0 flex-1 truncate">{r.item.title}</span>
						<span class="text-xs text-muted max-sm:hidden">{timeAgo(r.item.updatedAt)}</span>
						{#if r.item.assignees[0]}<Avatar user={r.item.assignees[0]} size={22} />{/if}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</main>
