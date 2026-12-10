<!-- For you: your open work across spaces, items you opened lately, starred filters and items you watch. -->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { Item } from '@boardapp/shared';
	type SearchResult = { spaceId: string; spaceKey: string; item: Item };
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { timeAgo } from '#lib/board.js';
	import { savedFilterHref, savedFiltersKey } from '#lib/filters/saved.js';
	import { RECENT_EVENT, clearRecentViews, keysQuery, recentViews, type RecentView } from '#lib/foryou/recent.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { Eye, History, Star, UserCheck } from '@lucide/svelte';

	const ASSIGNED_Q = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';
	const WATCHING_Q = 'watcher = currentUser() ORDER BY updated DESC';

	const search = (q: string) => api('GET /search', { query: { q } });
	const me = createQuery(() => ({ queryKey: qk.me, queryFn: () => api('GET /me') }));
	const assigned = createQuery(() => ({ queryKey: ['for-you', 'assigned'], queryFn: () => search(ASSIGNED_Q) }));
	const watching = createQuery(() => ({ queryKey: ['for-you', 'watching'], queryFn: () => search(WATCHING_Q) }));
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters') }));
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));

	let recent = $state<RecentView[]>(recentViews());
	$effect(() => {
		const again = () => (recent = recentViews());
		window.addEventListener(RECENT_EVENT, again);
		window.addEventListener('storage', again);
		return () => {
			window.removeEventListener(RECENT_EVENT, again);
			window.removeEventListener('storage', again);
		};
	});
	const recentQ = $derived(keysQuery(recent.map((r) => r.key)));
	// Latest title, type and status for the recent keys (closed or deleted items still show from the stored entry).
	const recentLookup = createQuery(() => ({
		queryKey: ['for-you', 'recent', recentQ],
		queryFn: () => search(recentQ!),
		enabled: !!recentQ
	}));
	const recentRows = $derived.by(() => {
		const byKey = new Map((recentLookup.data?.results ?? []).map((r) => [r.item.key.toLowerCase(), r]));
		return recent.map((v) => ({ view: v, hit: byKey.get(v.key.toLowerCase()) }));
	});
	const starred = $derived((filters.data?.filters ?? []).filter((f) => f.starred));

	const itemHref = (r: SearchResult) => `/s/${r.spaceKey}/item/${encodeURIComponent(r.item.key.slice(r.spaceKey.length + 1))}`;
	const firstName = $derived((me.data?.user.name || me.data?.user.login || '').split(' ')[0]);
</script>

<svelte:head><title>For you · boardapp</title></svelte:head>

{#snippet rows(list: SearchResult[], label: string)}
	<ul class="divide-y divide-line rounded-md border border-line" aria-label={label}>
		{#each list as r (r.item.id)}
			<li>
				<a href={itemHref(r)} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
					<TypeIcon type={r.item.type} />
					<ItemKey itemKey={r.item.key} compact done={r.item.state === 'CLOSED'} class="min-w-24 shrink-0" />
					<span class="min-w-0 flex-1 truncate">{r.item.title}</span>
					<span class="text-xs text-muted max-sm:hidden">{timeAgo(r.item.updatedAt)}</span>
					{#if r.item.assignees[0]}<Avatar user={r.item.assignees[0]} size={22} />{/if}
				</a>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet status(q: { isPending: boolean; isError: boolean }, what: string)}
	{#if q.isPending}
		<div class="skeleton h-24 w-full rounded-md"></div>
	{:else if q.isError}
		<p class="rounded-md border border-line p-4 text-sm text-muted" role="alert">Could not load {what}. Try again in a moment.</p>
	{/if}
{/snippet}

<main class="mx-auto w-full max-w-4xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">For you</h1>
	<p class="mb-6 text-muted">{firstName ? `Hi ${firstName}, here` : 'Here'} is your open work across every space.</p>

	<section class="mb-8" aria-labelledby="fy-assigned">
		<h2 id="fy-assigned" class="mb-2 flex items-center gap-2 text-md font-semibold">
			<UserCheck size={16} /> Assigned to me
			{#if assigned.data}<span class="text-sm font-normal text-muted">{assigned.data.results.length}</span>{/if}
		</h2>
		{#if assigned.data}
			{#if assigned.data.results.length}
				{@render rows(assigned.data.results, 'Assigned to me')}
			{:else}
				<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">Nothing open is assigned to you. Pick something up from a backlog.</p>
			{/if}
		{:else}
			{@render status(assigned, 'your assigned items')}
		{/if}
	</section>

	<section class="mb-8" aria-labelledby="fy-recent">
		<h2 id="fy-recent" class="mb-2 flex items-center gap-2 text-md font-semibold">
			<History size={16} /> Recently viewed
			{#if recent.length}
				<button class="btn btn-subtle btn-sm ml-auto font-normal" onclick={() => clearRecentViews()}>Clear</button>
			{/if}
		</h2>
		{#if recent.length}
			<ul class="divide-y divide-line rounded-md border border-line" aria-label="Recently viewed">
				{#each recentRows as { view, hit } (view.key)}
					<li>
						<a href={hit ? itemHref(hit) : view.href} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
							{#if hit}<TypeIcon type={hit.item.type} />{:else}<span class="w-4"></span>{/if}
							<span class="w-24 shrink-0 font-mono text-xs text-muted {hit?.item.state === 'CLOSED' ? 'line-through' : ''}">{hit?.item.key ?? view.key}</span>
							<span class="min-w-0 flex-1 truncate">{hit?.item.title ?? view.title ?? (recentLookup.isPending ? '' : 'Item not found')}</span>
							<span class="text-xs text-muted max-sm:hidden" title="Viewed {new Date(view.at).toLocaleString()}">viewed {timeAgo(view.at)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">Items you open show up here, newest first. This list stays in this browser.</p>
		{/if}
	</section>

	<section class="mb-8" aria-labelledby="fy-filters">
		<h2 id="fy-filters" class="mb-2 flex items-center gap-2 text-md font-semibold"><Star size={16} /> Starred filters</h2>
		{#if filters.data}
			{#if starred.length}
				<ul class="divide-y divide-line rounded-md border border-line" aria-label="Starred filters">
					{#each starred as f (f.id)}
						<li>
							<a href={savedFilterHref(f, spaces.data?.spaces ?? [])} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
								<Star size={14} class="text-warning" fill="currentColor" />
								<span class="min-w-0 flex-1 truncate">{f.name}</span>
								<span class="max-w-[50%] truncate font-mono text-xs text-muted max-sm:hidden">{f.query}</span>
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">
					No starred filters yet. Star one on the <a class="text-link hover:underline" href="/filters">Filters page</a> to keep it here.
				</p>
			{/if}
		{:else}
			{@render status(filters, 'your filters')}
		{/if}
	</section>

	<section class="mb-8" aria-labelledby="fy-watching">
		<h2 id="fy-watching" class="mb-2 flex items-center gap-2 text-md font-semibold">
			<Eye size={16} /> Watching
			{#if watching.data}<span class="text-sm font-normal text-muted">{watching.data.results.length}</span>{/if}
		</h2>
		{#if watching.data}
			{#if watching.data.results.length}
				{@render rows(watching.data.results, 'Watching')}
			{:else}
				<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">You are not watching anything. Use Watch on an item to follow its changes.</p>
			{/if}
		{:else}
			{@render status(watching, 'the items you watch')}
		{/if}
	</section>
</main>
