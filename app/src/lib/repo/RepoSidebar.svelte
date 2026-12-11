<!--
	The sidebar beside a repository board, as in a space (routes/s/[key]/+layout.svelte): the repository at the top,
	then your spaces and starred filters. Signed in only (a visitor has neither); hidden on phones like a space's.
-->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { ui } from '#lib/ui.svelte.js';
	import { fadeQuick, fold } from '#lib/ui/motion.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { isBoardFilter, savedFilterHref, savedFiltersKey, sortFilters } from '#lib/filters/saved.js';
	import { ChevronsLeft, ChevronsRight, Star } from '@lucide/svelte';

	let { owner, name, avatarUrl, isPrivate }: { owner: string; name: string; avatarUrl: string | null; isPrivate: boolean } = $props();

	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const savedFilters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), staleTime: 60_000 }));
	// Board filters belong to their space's board; search filters work anywhere.
	const starred = $derived(sortFilters((savedFilters.data?.filters ?? []).filter((f) => f.starred && !isBoardFilter(f))));
	const collapsed = $derived(ui.sidebarCollapsed);
</script>

<aside class="sidebar-motion z-sidebar flex shrink-0 flex-col overflow-x-hidden border-r border-line bg-surface max-md:hidden {collapsed ? 'w-sidebar-collapsed' : 'w-sidebar'}" data-testid="repo-sidebar">
	<div class="flex items-center gap-2 p-3">
		<span class="shrink-0"><Avatar user={{ login: owner, avatarUrl }} size={32} /></span>
		{#if !collapsed}
			<span class="min-w-0" transition:fadeQuick>
				<span class="block truncate font-semibold" title={`${owner}/${name}`}>{name}</span>
				<span class="block truncate text-xs text-muted">{isPrivate ? 'Private repository' : 'GitHub repository'}</span>
			</span>
		{/if}
	</div>
	<nav aria-label="Spaces" class="mt-2">
		{#if !collapsed}<div class="px-4 pb-1 text-xs font-semibold whitespace-nowrap text-muted uppercase" transition:fold>Spaces</div>{/if}
		<ul class="flex flex-col gap-0.5 px-2">
			{#each spaces.data?.spaces ?? [] as sp (sp.id)}
				<li>
					<a href={`/s/${sp.key}`} title={collapsed ? sp.name : undefined} class="flex items-center gap-2 rounded-sm py-1.5 pr-2.5 pl-2 text-sm hover:bg-hover">
						<span class="flex h-5 min-w-6 shrink-0 items-center justify-center rounded-xs bg-accent-subtle px-0.5 font-mono text-[10px] font-semibold text-link">{sp.key.slice(0, 3)}</span>
						{#if !collapsed}<span class="truncate whitespace-nowrap" transition:fadeQuick>{sp.name}</span>{/if}
					</a>
				</li>
			{:else}
				{#if !collapsed && spaces.isSuccess}<li class="px-2 py-1 text-xs text-muted"><a class="text-link hover:underline" href="/spaces/new">Make a space</a> for sprints and reports.</li>{/if}
			{/each}
		</ul>
	</nav>
	{#if !collapsed}
		<div class="mt-5 px-2 whitespace-nowrap" transition:fadeQuick>
			<div class="flex items-center px-2 pb-1 text-xs font-semibold text-muted uppercase">
				<span>Starred filters</span>
				<a class="ml-auto font-normal normal-case text-link hover:underline" href="/filters">All</a>
			</div>
			<ul class="flex flex-col gap-0.5">
				{#each starred as f (f.id)}
					<li>
						<a href={savedFilterHref(f, spaces.data?.spaces ?? [], 'board')} class="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-hover">
							<Star size={14} class="shrink-0 fill-current text-priority-medium" /><span class="truncate">{f.name}</span>
						</a>
					</li>
				{:else}
					<li class="px-2 py-1 text-xs text-muted">Star a filter to keep it here.</li>
				{/each}
			</ul>
		</div>
	{/if}
	<button class="icon-btn m-2 mt-auto self-end" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onclick={() => (ui.sidebarCollapsed = !ui.sidebarCollapsed)}>
		{#if collapsed}<ChevronsRight size={16} />{:else}<ChevronsLeft size={16} />{/if}
	</button>
</aside>
