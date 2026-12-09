<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, MOCK, mockSetSignedIn } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { openCreate, ui } from '#lib/ui.svelte.js';
	import { toastError } from '#lib/toast.svelte.js';
	import Menu from '#lib/ui/Menu.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import NotificationBell from '#lib/notifications/Bell.svelte';
	import { loadTheme, saveTheme, type Theme } from '#lib/theme.js';
	import { ChevronDown, LayoutGrid, Menu as MenuIcon, Plus, Search } from '@lucide/svelte';

	const qc = useQueryClient();
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const currentKey = $derived(page.params.key);
	let q = $state('');
	let searchEl: HTMLInputElement | undefined = $state();

	$effect(() => {
		if (ui.searchFocus) searchEl?.focus();
	});

	function submitSearch(e: SubmitEvent) {
		e.preventDefault();
		goto(`/search?q=${encodeURIComponent(q.trim())}`);
	}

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
				<a role="menuitem" class="menu-item" href={`/s/${s.key}/board`} onclick={close}>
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

	<form role="search" class="relative ml-auto w-72 max-md:w-40 max-sm:hidden" onsubmit={submitSearch}>
		<Search size={16} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
		<input bind:this={searchEl} bind:value={q} class="input pl-8" placeholder="Search work items" aria-label="Search work items" aria-keyshortcuts="/" />
	</form>
	<a href="/search" class="icon-btn ml-auto sm:hidden" aria-label="Search"><Search size={20} /></a>

	<button class="btn btn-primary max-sm:px-2" onclick={() => openCreate()} aria-keyshortcuts="c"><Plus size={16} /><span class="max-sm:hidden">Create</span></button>

	<NotificationBell />

	<Menu label="Your profile and settings" align="right" triggerClass="rounded-pill">
		{#snippet trigger()}
			<Avatar user={ui.me?.user} size={28} />
		{/snippet}
		{#snippet children(close)}
			<div class="border-b border-line px-3 py-2">
				<div class="font-semibold">{ui.me?.user.name ?? ui.me?.user.login}</div>
				<div class="text-sm text-muted">@{ui.me?.user.login}</div>
			</div>
			<a role="menuitem" class="menu-item" href="/settings/notifications" onclick={close}>Notification settings</a>
			<a role="menuitem" class="menu-item" href="/settings/connected-apps" onclick={close}>Connected apps</a>
			<button role="menuitem" class="menu-item" onclick={() => { close(); ui.shortcutsOpen = true; }}>Keyboard shortcuts</button>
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
</header>
