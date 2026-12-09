<!-- Space shell: sidebar (drawer on phones), space data and live updates for every page under /s/[key]. -->
<script lang="ts">
	import type { LiveHint } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { SvelteMap } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { fetchAllItems, fetchSpace, qk } from '$lib/queries';
	import { connectLive, type LiveStatus } from '$lib/live';
	import { refreshItems } from '$lib/liveSync';
	import { startChangePoll } from '$lib/changePoll';
	import { setSpaceCtx, ui } from '$lib/ui.svelte';
	import { toast } from '$lib/toast.svelte';
	import { ChevronsLeft, ChevronsRight, Columns3, Eye, ListTodo, Settings, Package, Puzzle, Star, Table2, X } from '@lucide/svelte';
	import { isBoardFilter, savedFilterHref, savedFiltersKey, sortFilters } from '$lib/filters/saved';

	let { children } = $props();
	const qc = useQueryClient();
	const key = $derived(page.params.key ?? '');

	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const sid = $derived(spaces.data?.spaces.find((s) => s.key.toUpperCase() === key.toUpperCase())?.id);
	const space = createQuery(() => ({ queryKey: qk.space(sid ?? ''), queryFn: () => fetchSpace(sid!), enabled: !!sid }));
	let liveStatus = $state<LiveStatus>('connecting');
	const items = createQuery(() => ({
		queryKey: qk.items(sid ?? ''),
		queryFn: () => fetchAllItems(sid!),
		enabled: !!sid,
		// Fallback when the live socket is down: refetch every 60 seconds while the tab is visible.
		refetchInterval: liveStatus === 'down' ? 60_000 : false,
		refetchIntervalInBackground: false
	}));
	const flashes = new SvelteMap<string, string>();

	setSpaceCtx({
		get key() {
			return key;
		},
		get sid() {
			return sid;
		},
		get space() {
			return space.data;
		},
		get items() {
			return items.data;
		},
		get itemsLoading() {
			return items.isPending;
		},
		get itemsError() {
			return items.error;
		},
		get canWrite() {
			return !!space.data && space.data.viewerPermission !== 'read';
		},
		get isAdmin() {
			return space.data?.viewerPermission === 'admin';
		},
		refetchItems: () => items.refetch(),
		flashes
	});

	function onHint(h: LiveHint) {
		if (!sid) return;
		if (h.t === 'items') {
			// REV-13: refetch only the hinted items and merge them, not the whole space.
			void refreshItems(qc, sid, h.ids);
			for (const id of h.ids) qc.invalidateQueries({ queryKey: qk.comments(id) });
			if (h.by && h.by !== ui.me?.user.login) {
				for (const id of h.ids) flashes.set(id, h.by);
				setTimeout(() => h.ids.forEach((id) => flashes.delete(id)), 2500);
			}
		} else if (h.t === 'comments') {
			qc.invalidateQueries({ queryKey: qk.comments(h.itemId) });
		} else if (h.t === 'config') {
			qc.invalidateQueries({ queryKey: qk.space(sid) });
			if (h.by !== ui.me?.user.login) toast(`${h.by} changed the space settings`);
		} else {
			qc.invalidateQueries({ queryKey: qk.space(sid) });
			qc.invalidateQueries({ queryKey: qk.items(sid) });
		}
	}

	$effect(() => {
		if (!sid) return;
		return connectLive(sid, onHint, (s) => (liveStatus = s));
	});

	// REV-04: github.com edits send no hint (spaces are in poll mode), so ask the Worker what changed every
	// 30 seconds while the tab is visible, whatever the socket state, and once when the tab becomes visible.
	$effect(() => {
		if (!sid || space.data?.syncMode !== 'poll') return;
		const id = sid;
		return startChangePoll({
			sid: id,
			listFetchedAt: () => qc.getQueryState(qk.items(id))?.dataUpdatedAt ?? 0,
			onFull: () => qc.invalidateQueries({ queryKey: qk.items(id) }),
			onIds: (ids) => refreshItems(qc, id, ids)
		});
	});

	const savedFilters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), staleTime: 60_000 }));
	const starred = $derived(sortFilters((savedFilters.data?.filters ?? []).filter((f) => f.starred && (!isBoardFilter(f) || f.spaceId === sid))));
	// Grouped like Jira's space sidebar: planning views first, then releases and components, then settings.
	const isKanban = $derived(space.data?.config.boards[0]?.type === 'kanban');
	const navGroups = $derived([
		{
			title: 'Planning',
			items: [
				...(isKanban && !space.data?.config.boards[0]?.kanbanBacklog ? [] : [{ href: `/s/${key}/backlog`, label: 'Backlog', I: ListTodo }]),
				{ href: `/s/${key}/board`, label: 'Board', I: Columns3 },
				{ href: `/s/${key}/list`, label: 'List', I: Table2 }
			]
		},
		{
			title: 'Development',
			items: [
				{ href: `/s/${key}/releases`, label: 'Releases', I: Package },
				{ href: `/s/${key}/components`, label: 'Components', I: Puzzle }
			]
		},
		{ title: '', items: [{ href: `/s/${key}/settings/board`, label: 'Space settings', I: Settings }] }
	]);
	$effect(() => {
		page.url.pathname;
		ui.drawerOpen = false;
	});
</script>

{#snippet sidebar(collapsed: boolean)}
	<div class="flex items-center gap-2 p-3 {collapsed ? 'justify-center' : ''}">
		<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-subtle font-mono text-xs font-semibold text-link">{key.slice(0, 3)}</span>
		{#if !collapsed}
			<span class="min-w-0">
				<span class="block truncate font-semibold">{space.data?.name ?? key}</span>
				<span class="block truncate text-xs text-muted">{space.data?.config.boards[0]?.type === 'kanban' ? 'Kanban space' : 'Scrum space'}</span>
			</span>
		{/if}
	</div>
	<nav aria-label="Space">
		{#each navGroups as g, gi (gi)}
			{#if gi > 0}<div class="mx-3 my-2 border-t border-line"></div>{/if}
			{#if g.title && !collapsed}<div class="px-4 pb-1 text-xs font-semibold text-muted uppercase">{g.title}</div>{/if}
			<ul class="flex flex-col gap-0.5 px-2" aria-label={g.title || undefined}>
				{#each g.items as n (n.href)}
					{@const current = page.url.pathname === n.href || (n.label === 'Space settings' && page.url.pathname.startsWith(`/s/${key}/settings`))}
					<li>
						<a
							href={n.href}
							aria-current={current ? 'page' : undefined}
							title={collapsed ? n.label : undefined}
							class="flex items-center gap-2 rounded-sm px-2 py-1.5 {current ? 'bg-selected text-link' : 'hover:bg-hover'} {collapsed ? 'justify-center' : ''}"
						>
							<n.I size={16} />{#if !collapsed}<span>{n.label}</span>{/if}
						</a>
					</li>
				{/each}
			</ul>
		{/each}
	</nav>
	{#if !collapsed}
		<!-- Starred personal filters: search ones everywhere, board ones in their own space. -->
		<div class="mt-4 px-2">
			<div class="flex items-center px-2 pb-1 text-xs font-semibold text-muted uppercase">
				<span>Starred filters</span>
				<a class="ml-auto font-normal normal-case text-link hover:underline" href="/filters">All</a>
			</div>
			<ul class="flex flex-col gap-0.5">
				{#each starred as f (f.id)}
					<li>
						<a href={savedFilterHref(f, spaces.data?.spaces ?? [], page.url.pathname.endsWith('/backlog') ? 'backlog' : page.url.pathname.endsWith('/list') ? 'list' : 'board')} class="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-hover">
							<Star size={14} class="shrink-0 fill-current text-priority-medium" /><span class="truncate">{f.name}</span>
						</a>
					</li>
				{:else}
					<li class="px-2 py-1 text-xs text-muted">Star a filter to keep it here.</li>
				{/each}
			</ul>
		</div>
	{/if}
{/snippet}

<aside class="z-sidebar flex shrink-0 flex-col border-r border-line bg-surface max-md:hidden {ui.sidebarCollapsed ? 'w-sidebar-collapsed' : 'w-sidebar'}">
	{@render sidebar(ui.sidebarCollapsed)}
	<button
		class="icon-btn m-2 mt-auto self-end"
		aria-label={ui.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
		onclick={() => (ui.sidebarCollapsed = !ui.sidebarCollapsed)}
	>
		{#if ui.sidebarCollapsed}<ChevronsRight size={16} />{:else}<ChevronsLeft size={16} />{/if}
	</button>
</aside>

{#if ui.drawerOpen}
	<div class="bg-overlay z-overlay fixed inset-0 md:hidden" aria-hidden="true" onclick={() => (ui.drawerOpen = false)}></div>
	<aside class="z-modal fixed inset-y-0 left-0 flex w-72 flex-col bg-surface shadow-overlay md:hidden" aria-label="Space menu">
		<button class="icon-btn self-end m-2" aria-label="Close menu" onclick={() => (ui.drawerOpen = false)}><X size={18} /></button>
		{@render sidebar(false)}
	</aside>
{/if}

<div class="flex min-w-0 flex-1 flex-col">
	{#if spaces.isPending || (sid && space.isPending)}
		<div class="flex flex-col gap-3 p-6" aria-busy="true">
			<div class="skeleton h-7 w-48"></div>
			<div class="flex gap-2">{#each [1, 2, 3, 4] as i (i)}<div class="skeleton h-80 w-column"></div>{/each}</div>
		</div>
	{:else if spaces.isError || space.isError}
		<div class="m-6 rounded-md border border-line p-6">
			<p class="mb-3">We could not load this space. {(spaces.error ?? space.error)?.message}</p>
			<button class="btn btn-secondary" onclick={() => (spaces.isError ? spaces.refetch() : space.refetch())}>Try again</button>
		</div>
	{:else if !sid}
		<div class="m-6 rounded-md border border-line p-6">
			<h1 class="mb-2 text-lg">No space called {key}</h1>
			<p class="mb-4 text-muted">It may have been renamed, or you may not have access to its repositories.</p>
			<a class="btn btn-primary" href="/spaces">See your spaces</a>
		</div>
	{:else}
		{#if space.data?.viewerPermission === 'read'}
			<div class="flex items-center gap-2 border-b border-line bg-info-subtle px-4 py-1.5 text-sm text-info-text" role="status">
				<Eye size={14} /> You have read access to this space. You can look around, but not change work items.
			</div>
		{/if}
		{#if liveStatus === 'down'}
			<div class="border-b border-line bg-warning-subtle px-4 py-1 text-sm text-warning-text" role="status">Live updates are paused. The board refreshes every minute.</div>
		{/if}
		{@render children()}
	{/if}
</div>
