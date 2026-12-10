<!-- Searchable work item picker (a combobox): search by key or title, done items hidden unless "Show done" is
     ticked, an optional "None" entry. Reusable: the Parent field and "Choose existing" sub-task use it. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import TypeIcon from './TypeIcon.svelte';

	let {
		items,
		exclude = [],
		label,
		id,
		placeholder = 'Search by key or title',
		isDone,
		none = undefined,
		current = undefined,
		disabled = false,
		autofocus = false,
		onpick
	}: {
		items: Item[];
		exclude?: string[];
		label: string;
		id?: string;
		placeholder?: string;
		/** Done items are hidden until "Show done" is ticked. */
		isDone: (it: Item) => boolean;
		/** Label of a first entry that picks nothing (null), such as "None". Undefined hides it. */
		none?: string;
		/** Text shown in the closed field, such as the current parent's key. */
		current?: string;
		disabled?: boolean;
		autofocus?: boolean;
		onpick: (it: Item | null) => void;
	} = $props();

	const uid = $props.id();
	const listId = `${uid}-list`;
	let q = $state('');
	let open = $state(false);
	let active = $state(0);
	let showDone = $state(false);
	let input: HTMLInputElement | undefined = $state();

	$effect(() => {
		if (autofocus) input?.focus();
	});

	type Row = { key: string; item: Item | null };
	const rows = $derived.by((): Row[] => {
		const s = q.trim().toLowerCase();
		const hits = items.filter((i) => !exclude.includes(i.id) && (showDone || !isDone(i)) && (!s || i.key.toLowerCase().includes(s) || i.title.toLowerCase().includes(s)));
		return [...(none !== undefined && !s ? [{ key: '-none', item: null }] : []), ...hits.slice(0, 30).map((i) => ({ key: i.id, item: i }))];
	});
	const hiddenDone = $derived(showDone ? 0 : items.filter((i) => !exclude.includes(i.id) && isDone(i)).length);
	$effect(() => {
		if (active >= rows.length) active = Math.max(0, rows.length - 1);
	});

	function choose(r: Row | undefined) {
		if (!r) return;
		onpick(r.item);
		q = '';
		open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			open = true;
			active = Math.min(rows.length - 1, active + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			active = Math.max(0, active - 1);
		} else if (e.key === 'Enter' && open) {
			e.preventDefault();
			choose(rows[active]);
		} else if (e.key === 'Escape' && open) {
			e.stopPropagation();
			open = false;
		}
	}
	// Focus moving to the "Show done" box keeps the list open.
	let root: HTMLDivElement | undefined = $state();
	function onOut(e: FocusEvent) {
		if (root && e.relatedTarget instanceof Node && root.contains(e.relatedTarget)) return;
		setTimeout(() => (open = false), 150);
	}
</script>

<div class="relative" bind:this={root} data-testid="item-picker" onfocusout={onOut}>
	<input
		bind:this={input}
		{id}
		class="input h-7 text-sm"
		role="combobox"
		aria-label={label}
		aria-expanded={open}
		aria-controls={listId}
		aria-autocomplete="list"
		aria-activedescendant={open && rows[active] ? `${uid}-o-${active}` : undefined}
		autocomplete="off"
		placeholder={current ?? placeholder}
		{disabled}
		bind:value={q}
		onfocus={() => (open = true)}
		onclick={() => (open = true)}
		oninput={() => ((open = true), (active = 0))}
		onkeydown={onKey}
	/>
	{#if open && !disabled}
		<div class="motion-pop z-dropdown absolute top-full right-0 left-0 mt-1 rounded-md border border-line bg-raised shadow-overlay">
			<ul id={listId} role="listbox" aria-label={label} class="max-h-64 overflow-auto py-1">
				{#each rows as r, i (r.key)}
					<!-- Keys are handled on the combobox input (aria-activedescendant), as the ARIA combobox pattern asks. -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id={`${uid}-o-${i}`}
						role="option"
						aria-selected={i === active}
						class="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm {i === active ? 'bg-hover' : ''}"
						onmousedown={(e) => e.preventDefault()}
						onclick={() => choose(r)}
						onmouseenter={() => (active = i)}
					>
						{#if r.item}
							<TypeIcon type={r.item.type} label={false} />
							<span class="font-mono text-xs text-muted {isDone(r.item) ? 'line-through' : ''}">{r.item.key}</span>
							<span class="min-w-0 flex-1 truncate">{r.item.title}</span>
						{:else}
							<span class="text-muted">{none}</span>
						{/if}
					</li>
				{:else}
					<li class="px-3 py-1.5 text-sm text-muted">No work items match{q ? ` "${q}"` : ''}</li>
				{/each}
			</ul>
			<label class="flex items-center gap-2 border-t border-line px-3 py-1.5 text-xs text-muted">
				<input type="checkbox" bind:checked={showDone} onmousedown={(e) => e.preventDefault()} />
				Show done items{hiddenDone ? ` (${hiddenDone} hidden)` : ''}
			</label>
		</div>
	{/if}
</div>
