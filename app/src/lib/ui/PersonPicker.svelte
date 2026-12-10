<!-- Searchable person picker (a combobox with a list of people). Optional first entries: Unassigned (clear) and
     Automatic (a person the caller works out, such as the component lead). Arrow keys move, Enter picks, Escape
     closes. Reusable: the item's Assignee field uses it; any field that picks a person can. -->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import Avatar from './Avatar.svelte';

	type Person = User;
	type Pick = { kind: 'person'; login: string } | { kind: 'none' } | { kind: 'auto'; login: string };
	let {
		people,
		exclude = [],
		label,
		id,
		placeholder = 'Search people',
		unassigned = false,
		auto = undefined,
		autoHint = 'Nobody to pick automatically',
		disabled = false,
		onpick
	}: {
		people: Person[];
		exclude?: string[];
		label: string;
		id?: string;
		placeholder?: string;
		/** Show an "Unassigned" entry that clears the field. */
		unassigned?: boolean;
		/** Show an "Automatic" entry: the login it picks, or null when nobody applies (shown disabled). Undefined hides it. */
		auto?: string | null;
		autoHint?: string;
		disabled?: boolean;
		onpick: (p: Pick) => void;
	} = $props();

	const uid = $props.id();
	const listId = `${uid}-list`;
	let q = $state('');
	let open = $state(false);
	let active = $state(0);
	let input: HTMLInputElement | undefined = $state();

	type Row = { key: string; text: string; sub?: string; person?: Person; pick: Pick | null };
	const rows = $derived.by((): Row[] => {
		const s = q.trim().toLowerCase();
		const out: Row[] = [];
		if (!s && unassigned) out.push({ key: '-none', text: 'Unassigned', pick: { kind: 'none' } });
		if (!s && auto !== undefined) out.push({ key: '-auto', text: 'Automatic', sub: auto ? `@${auto}` : autoHint, pick: auto ? { kind: 'auto', login: auto } : null });
		for (const p of people) {
			if (exclude.includes(p.login)) continue;
			if (s && !p.login.toLowerCase().includes(s) && !(p.name ?? '').toLowerCase().includes(s)) continue;
			out.push({ key: p.login, text: p.name ?? p.login, sub: p.name ? `@${p.login}` : undefined, person: p, pick: { kind: 'person', login: p.login } });
		}
		return out.slice(0, 50);
	});
	$effect(() => {
		if (active >= rows.length) active = Math.max(0, rows.length - 1);
	});

	function choose(r: Row | undefined) {
		if (!r?.pick) return;
		onpick(r.pick);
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
</script>

<div class="relative" data-testid="person-picker">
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
		{placeholder}
		{disabled}
		bind:value={q}
		onfocus={() => (open = true)}
		onclick={() => (open = true)}
		oninput={() => ((open = true), (active = 0))}
		onblur={() => setTimeout(() => (open = false), 150)}
		onkeydown={onKey}
	/>
	{#if open && !disabled}
		<ul id={listId} role="listbox" aria-label={label} class="motion-pop z-dropdown absolute top-full right-0 left-0 mt-1 max-h-64 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay">
			{#each rows as r, i (r.key)}
				<!-- Keys are handled on the combobox input (aria-activedescendant), as the ARIA combobox pattern asks. -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id={`${uid}-o-${i}`}
					role="option"
					aria-selected={i === active}
					aria-disabled={!r.pick}
					class="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm {i === active ? 'bg-hover' : ''} {r.pick ? '' : 'cursor-default text-muted'}"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => choose(r)}
					onmouseenter={() => (active = i)}
				>
					{#if r.person}<Avatar user={r.person} size={20} />{/if}
					<span class="min-w-0 flex-1 truncate">{r.text}</span>
					{#if r.sub}<span class="truncate text-xs text-muted">{r.sub}</span>{/if}
				</li>
			{:else}
				<li class="px-3 py-1.5 text-sm text-muted">No one matches "{q}"</li>
			{/each}
		</ul>
	{/if}
</div>
