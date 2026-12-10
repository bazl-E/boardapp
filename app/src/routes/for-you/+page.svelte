<!-- For you: tabs for work you touched lately, items you opened, your open work, starred things and items you watch.
     The tab lives in ?tab= (the top bar's Recent and Starred menus link to their tabs). -->
<script lang="ts">
	import { tabInk } from '#lib/ui/motion.js';
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { Item } from '@boardapp/shared';
	type SearchResult = { spaceId: string; spaceKey: string; item: Item };
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { timeAgo } from '#lib/board.js';
	import { savedFilterHref, savedFiltersKey } from '#lib/filters/saved.js';
	import { RECENT_EVENT, clearRecentViews, keysQuery, recentViews, type RecentView } from '#lib/foryou/recent.js';
	import { ASSIGNED_Q, FOR_YOU_TABS, forYouTab, WATCHING_Q, WORKED_ON_Q, type ForYouTab } from '#lib/foryou/tabs.js';
	import { groupRecentByDay } from '#lib/shell/navMenus.js';
	import { fetchStars, starGroups, starsKey, toggleStar } from '#lib/shell/stars.js';
	import { itemPath } from '#lib/attachments/spaceList.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { Star } from '@lucide/svelte';

	const qc = useQueryClient();
	const tab = $derived(forYouTab(page.url.searchParams.get('tab')));
	function setTab(t: ForYouTab) {
		goto(`/for-you?tab=${t}`, { replace: true, reset: false });
	}
	function onTabKey(e: KeyboardEvent, i: number) {
		const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (!d) return;
		e.preventDefault();
		const next = FOR_YOU_TABS[(i + d + FOR_YOU_TABS.length) % FOR_YOU_TABS.length]!;
		setTab(next.id);
		document.getElementById(`fy-tab-${next.id}`)?.focus();
	}

	const search = (q: string) => api('GET /search', { query: { q } });
	const me = createQuery(() => ({ queryKey: qk.me, queryFn: () => api('GET /me') }));
	const worked = createQuery(() => ({ queryKey: ['for-you', 'worked'], queryFn: () => search(WORKED_ON_Q), enabled: tab === 'worked' }));
	const assigned = createQuery(() => ({ queryKey: ['for-you', 'assigned'], queryFn: () => search(ASSIGNED_Q), enabled: tab === 'assigned' }));
	const watching = createQuery(() => ({ queryKey: ['for-you', 'watching'], queryFn: () => search(WATCHING_Q), enabled: tab === 'watching' }));
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), enabled: tab === 'starred' }));
	const stars = createQuery(() => ({ queryKey: starsKey, queryFn: fetchStars, enabled: tab === 'starred' }));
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
		enabled: !!recentQ && tab === 'viewed'
	}));
	const byKey = $derived(new Map((recentLookup.data?.results ?? []).map((r) => [r.item.key.toLowerCase(), r])));
	const recentGroups = $derived(groupRecentByDay(recent));
	const starredFilters = $derived((filters.data?.filters ?? []).filter((f) => f.starred));
	const starred = $derived(starGroups(stars.data?.stars ?? []));
	const spaceKeyOf = (sid: string) => spaces.data?.spaces.find((s) => s.id === sid)?.key;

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

{#snippet results(q: { isPending: boolean; isError: boolean; data?: { results: SearchResult[] } }, label: string, what: string, empty: string)}
	{#if q.data}
		{#if q.data.results.length}
			{@render rows(q.data.results, label)}
		{:else}
			<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">{empty}</p>
		{/if}
	{:else if q.isError}
		<p class="rounded-md border border-line p-4 text-sm text-muted" role="alert">Could not load {what}. Try again in a moment.</p>
	{:else}
		<div class="skeleton h-24 w-full rounded-md"></div>
	{/if}
{/snippet}

<main class="mx-auto w-full max-w-4xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">For you</h1>
	<p class="mb-4 text-muted">{firstName ? `Hi ${firstName}, here` : 'Here'} is your work across every space.</p>

	<div role="tablist" aria-label="For you" class="mb-4 flex gap-1 overflow-x-auto border-b border-line" use:tabInk>
		{#each FOR_YOU_TABS as t, i (t.id)}
			<button
				id={`fy-tab-${t.id}`}
				role="tab"
				aria-selected={tab === t.id}
				aria-controls="fy-panel"
				tabindex={tab === t.id ? 0 : -1}
				class="-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap {tab === t.id ? 'border-accent font-semibold text-link' : 'border-transparent text-muted hover:text-fg'}"
				onclick={() => setTab(t.id)}
				onkeydown={(e) => onTabKey(e, i)}
			>
				{t.label}
			</button>
		{/each}
	</div>

	<div id="fy-panel" role="tabpanel" aria-labelledby={`fy-tab-${tab}`}>
		{#if tab === 'worked'}
			{@render results(worked, 'Worked on', 'the items you worked on', 'Nothing you are assigned to or created changed in the last 30 days.')}
		{:else if tab === 'assigned'}
			{@render results(assigned, 'Assigned to me', 'your assigned items', 'Nothing open is assigned to you. Pick something up from a backlog.')}
		{:else if tab === 'watching'}
			{@render results(watching, 'Watching', 'the items you watch', 'You are not watching anything. Use Watch on an item to follow its changes.')}
		{:else if tab === 'viewed'}
			{#if recent.length}
				<div class="mb-2 flex"><button class="btn btn-subtle btn-sm ml-auto" onclick={() => clearRecentViews()}>Clear</button></div>
				<ul class="divide-y divide-line rounded-md border border-line" aria-label="Recently viewed">
					{#each recentGroups as g (g.group)}
						<li class="bg-sunken px-4 py-1 text-xs font-semibold text-muted" aria-hidden="true">{g.group}</li>
						{#each g.items as view (view.key)}
							{@const hit = byKey.get(view.key.toLowerCase())}
							<li>
								<a href={hit ? itemHref(hit) : view.href} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
									{#if hit}<TypeIcon type={hit.item.type} />{:else}<span class="w-4"></span>{/if}
									<span class="w-24 shrink-0 font-mono text-xs text-muted {hit?.item.state === 'CLOSED' ? 'line-through' : ''}">{hit?.item.key ?? view.key}</span>
									<span class="min-w-0 flex-1 truncate">{hit?.item.title ?? view.title ?? (recentLookup.isPending ? '' : 'Item not found')}</span>
									<span class="text-xs text-muted max-sm:hidden" title="Viewed {new Date(view.at).toLocaleString()}">viewed {timeAgo(view.at)}</span>
								</a>
							</li>
						{/each}
					{/each}
				</ul>
			{:else}
				<p class="rounded-md border border-dashed border-line p-4 text-sm text-muted">Items you open show up here, newest first. This list stays in this browser.</p>
			{/if}
		{:else}
			{#if stars.isPending || filters.isPending}
				<div class="skeleton h-24 w-full rounded-md"></div>
			{:else}
				<h2 class="mb-2 text-md font-semibold">Spaces</h2>
				{#if starred.spaces.length}
					<ul class="mb-6 divide-y divide-line rounded-md border border-line" aria-label="Starred spaces">
						{#each starred.spaces as s (s.targetId)}
							{@const k = spaceKeyOf(s.spaceId)}
							<li class="flex items-center gap-3 px-4 py-2.5">
								<button class="icon-btn size-7" aria-label={`Remove star from ${s.title ?? k}`} onclick={() => toggleStar(qc, s)}><Star size={14} class="fill-current text-priority-medium" /></button>
								{#if k}<a class="min-w-0 flex-1 truncate hover:underline" href={`/s/${k}`}>{s.title ?? k}</a>{:else}<span class="min-w-0 flex-1 truncate text-muted">{s.title}</span>{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="mb-6 rounded-md border border-dashed border-line p-4 text-sm text-muted">No starred spaces. Use the star next to a space's name.</p>
				{/if}
				<h2 class="mb-2 text-md font-semibold">Work items</h2>
				{#if starred.items.length}
					<ul class="mb-6 divide-y divide-line rounded-md border border-line" aria-label="Starred items">
						{#each starred.items as s (s.targetId)}
							{@const k = spaceKeyOf(s.spaceId)}
							<li class="flex items-center gap-3 px-4 py-2.5">
								<button class="icon-btn size-7" aria-label={`Remove star from ${s.key}`} onclick={() => toggleStar(qc, s)}><Star size={14} class="fill-current text-priority-medium" /></button>
								<span class="w-24 shrink-0 font-mono text-xs text-muted">{s.key}</span>
								{#if k && s.key}<a class="min-w-0 flex-1 truncate hover:underline" href={itemPath(k, s.key)}>{s.title}</a>{:else}<span class="min-w-0 flex-1 truncate">{s.title}</span>{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="mb-6 rounded-md border border-dashed border-line p-4 text-sm text-muted">No starred work items. Use the star in an item's header.</p>
				{/if}
				<h2 class="mb-2 text-md font-semibold">Filters</h2>
				{#if starredFilters.length}
					<ul class="divide-y divide-line rounded-md border border-line" aria-label="Starred filters">
						{#each starredFilters as f (f.id)}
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
			{/if}
		{/if}
	</div>
</main>
