<!-- Board and backlog filters: search, people, quick toggles, custom filters, the Filter menu, Clear. State lives in the URL. -->
<script lang="ts">
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { isFilterEmpty } from '@boardapp/shared';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { liveSearch } from '#lib/liveUrl.js';
	import { decodeFilter, encodeFilter, menuFilterCount, toggleIn, type UrlFilter } from '#lib/filterUrl.js';
	import { facets } from './apply';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { Bookmark, ListFilter, Search, X } from '@lucide/svelte';
	import SaveFilterDialog from './SaveFilterDialog.svelte';
	import CustomFilters from './CustomFilters.svelte';
	import FilterPopover from './FilterPopover.svelte';
	import { boardFilterQuery } from './saved';

	let {
		space,
		items,
		shown,
		showSprints = false,
		lead,
		extra
	}: { space: SpaceDetail; items: Item[]; shown: number; showSprints?: boolean; lead?: import('svelte').Snippet; extra?: import('svelte').Snippet } = $props();

	const f = $derived(decodeFilter(page.url.searchParams));
	const ctx = getSpaceCtx();
	// Epics come from the whole space: the board and backlog scopes leave them out (BUG-01).
	const fx = $derived(facets(items, ctx?.items ?? items));
	const me = $derived(ui.me?.user.login ?? '');
	const custom = $derived(space.config.boards[0]?.customFilters ?? []);
	const count = $derived(menuFilterCount(f));
	const empty = $derived(isFilterEmpty(f) && !(f.custom?.length ?? 0) && !f.query?.trim());
	// Phones: the toggles fold behind a "Filters (n)" button.
	let expanded = $state(false);
	let saveOpen = $state(false);
	const active = $derived(count + (f.assignees?.length ?? 0) + (f.custom?.length ?? 0) + (f.recentlyUpdated ? 1 : 0));
	let text = $state('');
	// Follow the URL's text (back, Clear, a saved filter), but only when that text changes: any other URL
	// change (say the Lanes select) while typing waits to be written used to put the old text back.
	// The echo of our own write is skipped, so it cannot undo what was typed since.
	let urlText: string | undefined;
	let sent: string | undefined;
	$effect(() => {
		const v = f.text ?? '';
		if (v === urlText) return;
		urlText = v;
		if (v === sent) {
			sent = undefined;
			return;
		}
		clearTimeout(t);
		t = undefined;
		text = v;
	});

	function set(next: UrlFilter) {
		const sp = encodeFilter(next, new URLSearchParams(liveSearch(page.url)));
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { replace: true, reset: false });
	}
	const patch = (p: Partial<UrlFilter>) => set({ ...decodeFilter(new URLSearchParams(liveSearch(page.url))), ...p });
	let t: ReturnType<typeof setTimeout> | undefined;
	let searchEl: HTMLInputElement | undefined = $state();
	/** The x in the search box: clears only the text, keeps the other filters, and keeps focus in the box. */
	function clearText() {
		clearTimeout(t);
		t = undefined;
		text = '';
		sent = urlText ? '' : undefined;
		patch({ text: undefined });
		searchEl?.focus();
	}
	function onText() {
		clearTimeout(t);
		t = setTimeout(() => {
			t = undefined;
			sent = text !== urlText ? text : undefined;
			patch({ text: text || undefined });
		}, 200);
	}
</script>

<!-- Room above (from the page title) and below (to the board, backlog or list): 16px and 12px, a little less on a phone. -->
<div class="flex flex-wrap items-center gap-2 pt-4 pb-3 max-sm:pt-3 max-sm:pb-2" data-tour="filters">
	<div class="relative w-48 max-sm:w-full" role="search">
		<Search size={14} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
		<input bind:this={searchEl} class="input h-7 pl-7 text-sm {text ? 'pr-7' : ''}" placeholder="Search this board" aria-label="Search this board" bind:value={text} oninput={onText} />
		{#if text}
			<button type="button" class="absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded-xs text-muted hover:bg-hover hover:text-fg" aria-label="Clear search text" onclick={clearText}><X size={12} /></button>
		{/if}
	</div>

	<button class="btn btn-sm sm:hidden {active ? 'bg-selected text-link' : 'btn-secondary'}" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
		<ListFilter size={14} /> Filters{active ? ` (${active})` : ''}
	</button>
	<div class="flex flex-wrap items-center gap-2 max-sm:w-full {expanded ? '' : 'max-sm:hidden'}">

	{#if fx.people.length > 0}
		<div class="flex items-center -space-x-1 hover:space-x-0.5" role="group" aria-label="Filter by assignee">
			{#each fx.people.slice(0, 6) as u (u.login)}
				{@const on = f.assignees?.includes(u.login) ?? false}
				<button class="rounded-pill transition-transform motion-fast hover:-translate-y-0.5" aria-pressed={on} title={u.name ?? u.login} onclick={() => patch({ assignees: toggleIn(f.assignees, u.login) })}>
					<Avatar user={u} size={26} ring={on} />
				</button>
			{/each}
			<button class="rounded-pill transition-transform motion-fast hover:-translate-y-0.5" aria-pressed={f.assignees?.includes('unassigned') ?? false} title="Unassigned" onclick={() => patch({ assignees: toggleIn(f.assignees, 'unassigned') })}>
				<Avatar user={null} size={26} ring={f.assignees?.includes('unassigned') ?? false} />
			</button>
		</div>
	{/if}

	{@render lead?.()}
	<CustomFilters {f} {patch} {custom} />
	<FilterPopover {space} {items} allItems={ctx?.items ?? items} {f} {set} {count} {showSprints} />
	{@render extra?.()}
	</div>

	{#if !empty}
		<button class="btn btn-sm btn-subtle" onclick={() => set({})}><X size={14} /> Clear filters</button>
		<button class="btn btn-sm btn-subtle" onclick={() => (saveOpen = true)}><Bookmark size={14} /> Save filter</button>
		<span class="text-sm text-muted" aria-live="polite">Showing {shown} of {items.length}</span>
	{/if}
</div>

<SaveFilterDialog bind:open={saveOpen} query={boardFilterQuery(page.url.searchParams)} spaceId={space.id} />
