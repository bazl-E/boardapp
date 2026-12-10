<!-- "Custom filters" dropdown: built-in quick filters plus the board's custom filters, several at once (AND). -->
<script lang="ts">
	import type { CustomFilter } from '@boardapp/shared';
	import { page } from '$app/state';
	import { toggleIn, type UrlFilter } from '#lib/filterUrl.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { ChevronDown } from '@lucide/svelte';

	let { f, patch, custom }: { f: UrlFilter; patch: (p: Partial<UrlFilter>) => void; custom: CustomFilter[] } = $props();
	const ctx = getSpaceCtx();
	let open = $state(false);
	let root: HTMLDivElement | undefined = $state();
	let needle = $state('');

	type Row = { id: string; name: string; title?: string; on: boolean; toggle: () => void };
	const builtins = $derived<Row[]>([
		{ id: 'mine', name: 'Assigned to me', on: f.assignees?.includes('me') ?? false, toggle: () => patch({ assignees: toggleIn(f.assignees, 'me') }) },
		{ id: 'reported', name: 'Reported by me', on: f.reporters?.includes('me') ?? false, toggle: () => patch({ reporters: toggleIn(f.reporters, 'me') }) },
		{ id: 'recent', name: 'Recently updated', on: !!f.recentlyUpdated, toggle: () => patch({ recentlyUpdated: f.recentlyUpdated ? undefined : true }) }
	]);
	const rows = $derived<Row[]>([
		...builtins,
		...custom.map((c) => ({ id: c.id, name: c.name, title: c.description ?? c.query, on: f.custom?.includes(c.id) ?? false, toggle: () => patch({ custom: toggleIn(f.custom, c.id) }) }))
	]);
	const visible = $derived(rows.filter((r) => !needle || r.name.toLowerCase().includes(needle.toLowerCase())));
	const n = $derived(rows.filter((r) => r.on).length);

	function onDoc(e: MouseEvent) {
		// composedPath is fixed at dispatch, so a click on something that unmounts itself still counts as inside.
		if (open && root && !e.composedPath().includes(root)) open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			open = false;
			(root?.querySelector('button') as HTMLButtonElement | null)?.focus();
		}
	}
</script>

<svelte:document onclick={onDoc} onkeydown={onKey} />

<div class="relative" bind:this={root}>
	<button type="button" class="btn btn-sm {n ? 'bg-selected text-link' : 'btn-subtle'}" aria-haspopup="dialog" aria-expanded={open} aria-label="Custom filters" onclick={() => (open = !open)}>
		Custom filters{n ? ` (${n})` : ''} <ChevronDown size={14} />
	</button>
	{#if open}
		<div role="dialog" aria-label="Custom filters" class="motion-pop z-dropdown absolute top-full left-0 mt-1 w-64 rounded-md border border-line bg-raised py-1 shadow-overlay">
			<div class="px-2 pb-1"><input class="input h-7 text-sm" placeholder="Search filters" aria-label="Search custom filters" bind:value={needle} /></div>
			<div class="max-h-72 overflow-auto">
				{#each visible as r (r.id)}
					<label class="menu-item cursor-pointer" title={r.title}>
						<input type="checkbox" checked={r.on} onchange={r.toggle} />
						<span class="truncate">{r.name}</span>
					</label>
				{:else}
					<p class="px-3 py-2 text-sm text-muted">No filter matches.</p>
				{/each}
			</div>
			{#if ctx}
				<div class="mt-1 border-t border-line px-3 pt-1.5 pb-1">
					<a class="text-sm text-link hover:underline" href={`/s/${ctx.key}/settings/board${page.url.pathname.endsWith('/settings/board') ? '' : '#custom-filters'}`}>Manage custom filters</a>
				</div>
			{/if}
		</div>
	{/if}
</div>
