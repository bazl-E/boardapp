<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, MOCK, mockSetSignedIn } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { openCreate, ui } from '#lib/ui.svelte.js';
	import { startTour } from './tourState.svelte';
	import { toastError } from '#lib/toast.svelte.js';
	import Menu from '#lib/ui/Menu.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import NotificationBell from '#lib/notifications/Bell.svelte';
	import { loadTheme, saveTheme, type Theme } from '#lib/theme.js';
	import SearchBox from '#lib/shell/SearchBox.svelte';
	import { RECENT_EVENT, recentViews, type RecentView } from '#lib/foryou/recent.js';
	import { groupRecentByDay } from '#lib/shell/navMenus.js';
	import { fetchStars, starGroups, starsKey } from '#lib/shell/stars.js';
	import { savedFilterHref, savedFiltersKey, sortFilters } from '#lib/filters/saved.js';
	import { itemPath } from '#lib/attachments/spaceList.js';
	import { ChevronDown, Filter, LayoutGrid, Menu as MenuIcon, Plus, Search, Star } from '@lucide/svelte';

	const qc = useQueryClient();
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const currentKey = $derived(page.params.key);

	// Recent menu: items viewed in this browser, by day. Read again each time the menu opens.
	let recentOpen = $state(false);
	let recent = $state<RecentView[]>([]);
	$effect(() => {
		const again = () => (recent = recentViews());
		if (recentOpen) again();
		window.addEventListener(RECENT_EVENT, again);
		return () => window.removeEventListener(RECENT_EVENT, again);
	});
	const recentGroups = $derived(groupRecentByDay(recent.slice(0, 15)));

	// Starred menu: spaces and items (D1) and starred filters.
	let starredOpen = $state(false);
	const stars = createQuery(() => ({ queryKey: starsKey, queryFn: fetchStars, staleTime: 60_000, enabled: starredOpen }));
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), staleTime: 60_000, enabled: starredOpen }));
	const starred = $derived(starGroups(stars.data?.stars ?? []));
	const starredFilters = $derived(sortFilters((filters.data?.filters ?? []).filter((f) => f.starred)).slice(0, 10));
	const spaceKeyOf = (sid: string) => spaces.data?.spaces.find((s) => s.id === sid)?.key;

	let theme = $state<Theme>(loadTheme());
	const THEMES: [Theme, string][] = [
		['light', 'Light'],
		['dark', 'Dark'],
		['system', 'Match the system']
	];
	function setTheme(t: Theme) {
		theme = t;
		saveTheme(t);
	}

	async function signOut() {
		try {
			await api('POST /auth/logout');
		} catch (e) {
			toastError(e, 'Sign out failed');
			return;
		}
		if (MOCK) mockSetSignedIn(false);
		qc.clear();
		goto('/');
	}
</script>

<header class="h-topbar z-topbar flex shrink-0 items-center gap-2 border-b border-line bg-canvas px-3">
	{#if currentKey}
		<button class="icon-btn md:hidden" aria-label="Open space menu" onclick={() => (ui.drawerOpen = true)}><MenuIcon size={20} /></button>
	{/if}
	<a href="/spaces" class="flex items-center gap-2 rounded-sm px-1 text-md font-semibold" aria-label="boardapp home">
		<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" class="text-accent">
			<rect x="1" y="1" width="6" height="20" rx="2" fill="currentColor" />
			<rect x="8.5" y="1" width="6" height="13" rx="2" fill="currentColor" opacity=".7" />
			<rect x="16" y="1" width="5" height="8" rx="2" fill="currentColor" opacity=".45" />
		</svg>
		<span class="max-sm:hidden">boardapp</span>
	</a>

	<Menu label="Switch space" triggerClass="btn btn-subtle max-sm:px-2">
		{#snippet trigger()}
			<LayoutGrid size={16} /><span class="max-sm:hidden">{currentKey ?? 'Spaces'}</span><ChevronDown size={14} />
		{/snippet}
		{#snippet children(close)}
			<div class="px-3 pt-1 pb-1 text-xs font-semibold text-muted">Your spaces</div>
			{#each spaces.data?.spaces ?? [] as s (s.id)}
				<a role="menuitem" class="menu-item" href={`/s/${s.key}`} onclick={close}>
					<span class="rounded-xs bg-accent-subtle px-1 font-mono text-xs text-link">{s.key}</span>
					<span class="truncate">{s.name}</span>
				</a>
			{:else}
				<div class="px-3 py-2 text-sm text-muted">{spaces.isPending ? 'Loading…' : 'No spaces yet'}</div>
			{/each}
			<div class="my-1 border-t border-line"></div>
			<a role="menuitem" class="menu-item" href="/for-you" onclick={close}>For you</a>
			<a role="menuitem" class="menu-item" href="/spaces" onclick={close}>All spaces</a>
			<a role="menuitem" class="menu-item" href="/spaces/new" onclick={close}>Create a space</a>
		{/snippet}
	</Menu>

	<Menu label="Filters" triggerClass="btn btn-subtle max-md:hidden">
		{#snippet trigger()}Filters<ChevronDown size={14} />{/snippet}
		{#snippet children(close)}
			<a role="menuitem" class="menu-item" href="/filters" onclick={close}>View all filters</a>
			<a role="menuitem" class="menu-item" href="/search" onclick={close}>Search work items</a>
		{/snippet}
	</Menu>

	<Menu label="Recent" triggerClass="btn btn-subtle max-lg:hidden" width="w-80" bind:open={recentOpen}>
		{#snippet trigger()}Recent<ChevronDown size={14} />{/snippet}
		{#snippet children(close)}
			{#each recentGroups as g (g.group)}
				<div class="px-3 pt-2 pb-1 text-xs font-semibold text-muted" role="presentation">{g.group}</div>
				{#each g.items as r (r.key)}
					<a role="menuitem" class="menu-item" href={r.href} onclick={close}>
						<span class="w-20 shrink-0 font-mono text-xs text-muted">{r.key}</span><span class="truncate">{r.title ?? ''}</span>
					</a>
				{/each}
			{:else}
				<div class="px-3 py-2 text-sm text-muted">Items you open show up here.</div>
			{/each}
			<div class="my-1 border-t border-line"></div>
			<a role="menuitem" class="menu-item" href="/for-you?tab=viewed" onclick={close}>View all recent items</a>
		{/snippet}
	</Menu>

	<Menu label="Starred" triggerClass="btn btn-subtle max-lg:hidden" width="w-80" bind:open={starredOpen}>
		{#snippet trigger()}Starred<ChevronDown size={14} />{/snippet}
		{#snippet children(close)}
			{#if stars.isPending}
				<div class="px-3 py-2 text-sm text-muted">Loading…</div>
			{:else if !starred.spaces.length && !starred.items.length && !starredFilters.length}
				<div class="px-3 py-2 text-sm text-muted">Star spaces, work items and filters to keep them here.</div>
			{:else}
				{#if starred.spaces.length}
					<div class="px-3 pt-2 pb-1 text-xs font-semibold text-muted" role="presentation">Spaces</div>
					{#each starred.spaces as s (s.targetId)}
						{@const k = spaceKeyOf(s.spaceId)}
						{#if k}
							<a role="menuitem" class="menu-item" href={`/s/${k}`} onclick={close}><Star size={14} class="shrink-0 fill-current text-priority-medium" aria-hidden="true" /><span class="truncate">{s.title ?? k}</span></a>
						{/if}
					{/each}
				{/if}
				{#if starred.items.length}
					<div class="px-3 pt-2 pb-1 text-xs font-semibold text-muted" role="presentation">Work items</div>
					{#each starred.items as s (s.targetId)}
						{@const k = spaceKeyOf(s.spaceId)}
						{#if k && s.key}
							<a role="menuitem" class="menu-item" href={itemPath(k, s.key)} onclick={close}>
								<span class="w-20 shrink-0 font-mono text-xs text-muted">{s.key}</span><span class="truncate">{s.title ?? ''}</span>
							</a>
						{/if}
					{/each}
				{/if}
				{#if starredFilters.length}
					<div class="px-3 pt-2 pb-1 text-xs font-semibold text-muted" role="presentation">Filters</div>
					{#each starredFilters as f (f.id)}
						<a role="menuitem" class="menu-item" href={savedFilterHref(f, spaces.data?.spaces ?? [])} onclick={close}><Filter size={14} class="shrink-0 text-muted" aria-hidden="true" /><span class="truncate">{f.name}</span></a>
					{/each}
				{/if}
			{/if}
			<div class="my-1 border-t border-line"></div>
			<a role="menuitem" class="menu-item" href="/for-you?tab=starred" onclick={close}>View all starred</a>
		{/snippet}
	</Menu>

	<SearchBox spaces={spaces.data?.spaces ?? []} />
	<a href="/search" class="icon-btn ml-auto sm:hidden" aria-label="Search"><Search size={20} /></a>

	<button class="btn btn-primary max-sm:px-2" onclick={() => openCreate()} aria-keyshortcuts="c" data-tour="create"><Plus size={16} /><span class="max-sm:hidden">Create</span></button>

	<NotificationBell />

	<span class="flex" data-tour="profile">
	<Menu label="Your profile and settings" align="right" triggerClass="rounded-pill">
		{#snippet trigger()}
			<Avatar user={ui.me?.user} size={28} />
		{/snippet}
		{#snippet children(close)}
			<div class="border-b border-line px-3 py-2">
				<div class="font-semibold">{ui.me?.user.name ?? ui.me?.user.login}</div>
				<div class="text-sm text-muted">@{ui.me?.user.login}</div>
			</div>
			<a role="menuitem" class="menu-item" href="/settings/account" onclick={close}>Account</a>
			<a role="menuitem" class="menu-item" href="/settings/notifications" onclick={close}>Notification settings</a>
			<a role="menuitem" class="menu-item" href="/settings/connected-apps" onclick={close}>Connected apps</a>
			<button role="menuitem" class="menu-item" onclick={() => { close(); ui.shortcutsOpen = true; }}>Keyboard shortcuts</button>
			<button role="menuitem" class="menu-item" onclick={() => { close(); startTour(); }}>Take the tour</button>
			<div class="border-t border-line px-3 pt-2 pb-1 text-xs font-semibold text-muted" id="theme-group-label">Theme</div>
			<div role="group" aria-labelledby="theme-group-label">
				{#each THEMES as [t, name] (t)}
					<button role="menuitemradio" aria-checked={theme === t} class="menu-item" onclick={() => setTheme(t)}>
						<span class="inline-block w-4" aria-hidden="true">{theme === t ? '✓' : ''}</span>{name}
					</button>
				{/each}
			</div>
			<div class="border-t border-line"></div>
			<button role="menuitem" class="menu-item" onclick={() => { close(); signOut(); }}>Sign out</button>
		{/snippet}
	</Menu>
	</span>
</header>
