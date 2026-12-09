<!-- Board and backlog filters: search, people, quick toggles, custom filters, the Filter menu, Clear. State lives in the URL. -->
<script lang="ts">
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { isFilterEmpty } from '@boardapp/shared';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { decodeFilter, encodeFilter, menuFilterCount, toggleIn, type UrlFilter } from '$lib/filterUrl';
	import { facets } from './apply';
	import Avatar from '$lib/ui/Avatar.svelte';
	import Menu from '$lib/ui/Menu.svelte';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import LabelChip from '$lib/ui/LabelChip.svelte';
	import { getSpaceCtx, ui } from '$lib/ui.svelte';
	import { Bookmark, ListFilter, Search, X } from '@lucide/svelte';
	import SaveFilterDialog from './SaveFilterDialog.svelte';
	import MoreFilters from './MoreFilters.svelte';
	import { boardFilterQuery } from './saved';

	let { space, items, shown, showSprints = false }: { space: SpaceDetail; items: Item[]; shown: number; showSprints?: boolean } = $props();

	const f = $derived(decodeFilter(page.url.searchParams));
	const ctx = getSpaceCtx();
	// Epics come from the whole space: the board and backlog scopes leave them out (BUG-01).
	const fx = $derived(facets(items, ctx?.items ?? items));
	const me = $derived(ui.me?.user.login ?? '');
	const custom = $derived(space.config.boards[0]?.customFilters ?? []);
	const count = $derived(menuFilterCount(f));
	const empty = $derived(isFilterEmpty(f) && !(f.custom?.length ?? 0));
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
		const sp = encodeFilter(next, new URLSearchParams(page.url.search));
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { replaceState: true, keepFocus: true, noScroll: true });
	}
	const patch = (p: Partial<UrlFilter>) => set({ ...f, ...p });
	let t: ReturnType<typeof setTimeout> | undefined;
	function onText() {
		clearTimeout(t);
		t = setTimeout(() => {
			t = undefined;
			sent = text !== urlText ? text : undefined;
			patch({ text: text || undefined });
		}, 200);
	}
	const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
</script>

{#snippet check(checked: boolean, label: string, onclick: () => void, icon?: import('svelte').Snippet)}
	<label class="menu-item cursor-pointer">
		<input type="checkbox" {checked} onchange={onclick} />
		{#if icon}{@render icon()}{/if}
		<span class="truncate">{label}</span>
	</label>
{/snippet}

<div class="flex flex-wrap items-center gap-2 py-2">
	<div class="relative w-48 max-sm:w-full" role="search">
		<Search size={14} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
		<input class="input h-7 pl-7 text-sm" placeholder="Search this board" aria-label="Search this board" bind:value={text} oninput={onText} />
	</div>

	<button class="btn btn-sm sm:hidden {active ? 'bg-selected text-link' : 'btn-secondary'}" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
		<ListFilter size={14} /> Filters{active ? ` (${active})` : ''}
	</button>
	<div class="flex flex-wrap items-center gap-2 max-sm:w-full {expanded ? '' : 'max-sm:hidden'}">

	{#if fx.people.length > 0}
		<div class="flex items-center -space-x-1 hover:space-x-0.5" role="group" aria-label="Filter by assignee">
			{#each fx.people.slice(0, 6) as u (u.login)}
				{@const on = f.assignees?.includes(u.login) ?? false}
				<button class="rounded-pill transition-all motion-fast hover:-translate-y-0.5" aria-pressed={on} title={u.name ?? u.login} onclick={() => patch({ assignees: toggleIn(f.assignees, u.login) })}>
					<Avatar user={u} size={26} ring={on} />
				</button>
			{/each}
			<button class="rounded-pill transition-all motion-fast hover:-translate-y-0.5" aria-pressed={f.assignees?.includes('unassigned') ?? false} title="Unassigned" onclick={() => patch({ assignees: toggleIn(f.assignees, 'unassigned') })}>
				<Avatar user={null} size={26} ring={f.assignees?.includes('unassigned') ?? false} />
			</button>
		</div>
	{/if}

	<button class="btn btn-sm {f.assignees?.includes('me') ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={f.assignees?.includes('me') ?? false} onclick={() => patch({ assignees: toggleIn(f.assignees, 'me') })}>Only my items</button>
	<button class="btn btn-sm {f.reporters?.includes('me') ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={f.reporters?.includes('me') ?? false} onclick={() => patch({ reporters: toggleIn(f.reporters, 'me') })}>Reported by me</button>
	<button class="btn btn-sm {f.recentlyUpdated ?'bg-selected text-link' : 'btn-subtle'}" aria-pressed={!!f.recentlyUpdated} onclick={() => patch({ recentlyUpdated: f.recentlyUpdated ? undefined : true })}>Recently updated</button>
	{#each custom as c (c.id)}
		{@const on = f.custom?.includes(c.id) ?? false}
		<button class="btn btn-sm {on ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={on} title={c.description ?? c.query} onclick={() => patch({ custom: toggleIn(f.custom, c.id) })}>{c.name}</button>
	{/each}

	<Menu label="Filter" triggerClass="btn btn-sm {count ? 'bg-selected text-link' : 'btn-subtle'}" width="w-72">
		{#snippet trigger()}<ListFilter size={14} /> Filter{count ? ` (${count})` : ''}{/snippet}
		{#snippet children()}
			<div class="px-3 pt-2 text-xs font-semibold text-muted">Work type</div>
			{#each TYPES as ty (ty)}
				{#snippet ic()}<TypeIcon type={ty} label={false} />{/snippet}
				{@render check(f.types?.includes(ty) ?? false, ty, () => patch({ types: toggleIn(f.types, ty) }), ic)}
			{/each}
			<div class="px-3 pt-2 text-xs font-semibold text-muted">Priority</div>
			{#each space.priorities as p (p.id)}
				{#snippet ic()}<PriorityIcon priority={p} all={space.priorities} />{/snippet}
				{@render check(f.priorities?.includes(p.id) ?? false, p.name, () => patch({ priorities: toggleIn(f.priorities, p.id) }), ic)}
			{/each}
			{@render check(f.priorities?.includes('none') ?? false, 'No priority', () => patch({ priorities: toggleIn(f.priorities, 'none') }))}
			<div class="px-3 pt-2 text-xs font-semibold text-muted">Status</div>
			{#each space.statuses as s (s.id)}
				{@render check(f.statuses?.includes(s.id) ?? false, s.name, () => patch({ statuses: toggleIn(f.statuses, s.id) }))}
			{/each}
			{#if fx.labels.length}
				<div class="px-3 pt-2 text-xs font-semibold text-muted">Label</div>
				{#each fx.labels as l (l.name)}
					{#snippet ic()}<LabelChip label={l} />{/snippet}
					{@render check(f.labels?.includes(l.name) ?? false, '', () => patch({ labels: toggleIn(f.labels, l.name) }), ic)}
				{/each}
			{/if}
			{#if fx.epics.length}
				<div class="px-3 pt-2 text-xs font-semibold text-muted">Epic</div>
				{#each fx.epics as e (e.id)}
					{@render check(f.parents?.includes(e.id) ?? false, `${e.key} ${e.title}`, () => patch({ parents: toggleIn(f.parents, e.id) }))}
				{/each}
				{@render check(f.parents?.includes('none') ?? false, 'No epic', () => patch({ parents: toggleIn(f.parents, 'none') }))}
			{/if}
			{#if fx.components.length}
				<div class="px-3 pt-2 text-xs font-semibold text-muted">Component</div>
				{#each fx.components as c (c)}
					{@render check(f.components?.includes(c) ?? false, c, () => patch({ components: toggleIn(f.components, c) }))}
				{/each}
			{/if}
			{#if fx.versions.length}
				<div class="px-3 pt-2 text-xs font-semibold text-muted">Version</div>
				{#each fx.versions as v (v)}
					{@render check(f.versions?.includes(v) ?? false, v, () => patch({ versions: toggleIn(f.versions, v) }))}
				{/each}
				{@render check(f.versions?.includes('none') ?? false, 'No version', () => patch({ versions: toggleIn(f.versions, 'none') }))}
			{/if}
			{#if showSprints}
				<div class="px-3 pt-2 text-xs font-semibold text-muted">Sprint</div>
				{#each space.sprints.filter((s) => s.state !== 'closed') as s (s.id)}
					{@render check(f.sprints?.includes(s.id) ?? false, s.title, () => patch({ sprints: toggleIn(f.sprints, s.id) }))}
				{/each}
				{@render check(f.sprints?.includes('none') ?? false, 'Backlog', () => patch({ sprints: toggleIn(f.sprints, 'none') }))}
			{/if}
			<div class="px-3 pt-2 text-xs font-semibold text-muted">Flagged</div>
			{@render check(f.flagged === true, 'Only flagged', () => patch({ flagged: f.flagged === true ? undefined : true }))}
			{@render check(f.flagged === false, 'Not flagged', () => patch({ flagged: f.flagged === false ? undefined : false }))}
			<div class="px-3 pt-2 text-xs font-semibold text-muted">Due date</div>
			{@render check(f.due?.includes('overdue') ?? false, 'Overdue', () => patch({ due: toggleIn(f.due, 'overdue') as UrlFilter['due'] }))}
			{@render check(f.due?.includes('thisWeek') ?? false, 'Due this week', () => patch({ due: toggleIn(f.due, 'thisWeek') as UrlFilter['due'] }))}
			{@render check(f.due?.includes('none') ?? false, 'No due date', () => patch({ due: toggleIn(f.due, 'none') as UrlFilter['due'] }))}
			<MoreFilters {f} {patch} reporters={fx.reporters} />
			<div class="h-1"></div>
		{/snippet}
	</Menu>
	</div>

	{#if !empty}
		<button class="btn btn-sm btn-subtle" onclick={() => set({})}><X size={14} /> Clear filters</button>
		<button class="btn btn-sm btn-subtle" onclick={() => (saveOpen = true)}><Bookmark size={14} /> Save filter</button>
		<span class="text-sm text-muted" aria-live="polite">Showing {shown} of {items.length}</span>
	{/if}
</div>

<SaveFilterDialog bind:open={saveOpen} query={boardFilterQuery(page.url.searchParams)} spaceId={space.id} />
