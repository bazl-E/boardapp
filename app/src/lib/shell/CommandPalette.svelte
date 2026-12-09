<!-- Command palette (Ctrl or Cmd+K): jump to a space, work item key or saved filter, or run an action. -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { openCreate, ui } from '#lib/ui.svelte.js';
	import { savedFilterHref, savedFiltersKey } from '#lib/filters/saved.js';
	import { toast } from '#lib/toast.svelte.js';
	import { paletteEntries, type PaletteEntry } from './palette';
	import { setShortcutsEnabled, shortcuts } from './shortcuts.svelte';

	let { open = $bindable(false) }: { open?: boolean } = $props();
	let query = $state('');
	let active = $state(0);
	let input: HTMLInputElement | undefined = $state();
	// Phones get a shorter placeholder so it fits a 375px screen.
	let narrow = $state(false);
	$effect(() => {
		const mq = window.matchMedia('(max-width: 639px)');
		narrow = mq.matches;
		const on = () => (narrow = mq.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});

	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces'), enabled: open }));
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), enabled: open, staleTime: 60_000 }));
	const entries = $derived(
		paletteEntries(query, {
			spaces: spaces.data?.spaces ?? [],
			filters: (filters.data?.filters ?? []).map((f) => ({ id: f.id, name: f.name, href: savedFilterHref(f, spaces.data?.spaces ?? []) })),
			shortcutsOn: shortcuts.enabled,
			currentKey: page.params.key?.toUpperCase()
		})
	);
	$effect(() => {
		if (open) {
			query = '';
			active = 0;
			queueMicrotask(() => input?.focus());
		}
	});
	$effect(() => {
		void query;
		active = 0;
	});

	function run(e: PaletteEntry | undefined) {
		if (!e) return;
		open = false;
		if (e.href) void goto(e.href);
		else if (e.action === 'create') openCreate();
		else if (e.action === 'shortcuts') ui.shortcutsOpen = true;
		else if (e.action === 'toggle-shortcuts') {
			setShortcutsEnabled(!shortcuts.enabled);
			toast(shortcuts.enabled ? 'Keyboard shortcuts are on' : 'Keyboard shortcuts are off');
		}
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			active = Math.min(active + 1, entries.length - 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			active = Math.max(active - 1, 0);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			run(entries[active]);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			open = false;
		}
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="z-modal fixed inset-0 flex items-start justify-center bg-black/40 pt-[12vh]" onclick={(e) => e.target === e.currentTarget && (open = false)}>
		<div role="dialog" aria-modal="true" aria-label="Command palette" class="w-full max-w-lg overflow-hidden rounded-md border border-line bg-raised shadow-lg max-sm:mx-4">
			<input
				bind:this={input}
				bind:value={query}
				onkeydown={onKey}
				class="w-full border-b border-line bg-transparent px-4 py-3 text-md text-ellipsis outline-none"
				placeholder={narrow ? 'Space, item key, filter or command' : 'Jump to a space, item key or filter, or type a command'}
				role="combobox"
				aria-expanded="true"
				aria-controls="palette-list"
				aria-activedescendant={entries[active] ? `pal-${active}` : undefined}
				aria-label="Command"
			/>
			<ul id="palette-list" role="listbox" aria-label="Results" class="max-h-[50vh] overflow-auto py-1">
				{#each entries as e, i (e.id)}
					{#if i === 0 || entries[i - 1]!.group !== e.group}
						<li role="presentation" class="px-4 pt-2 pb-1 text-xs font-semibold text-muted uppercase">{e.group}</li>
					{/if}
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id={`pal-${i}`}
						role="option"
						aria-selected={i === active}
						class="flex cursor-pointer items-center justify-between px-4 py-1.5 text-sm {i === active ? 'bg-hover' : ''}"
						onmousemove={() => (active = i)}
						onclick={() => run(e)}
					>
						<span>{e.label}</span>
						{#if e.hint}<kbd class="rounded-xs border border-line px-1 font-mono text-xs text-muted">{e.hint}</kbd>{/if}
					</li>
				{:else}
					<li class="px-4 py-3 text-sm text-muted">Nothing matches.</li>
				{/each}
			</ul>
		</div>
	</div>
{/if}
