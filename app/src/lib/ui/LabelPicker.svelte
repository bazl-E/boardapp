<!-- Multi-select labels with search and "Create label". Component and flag labels are hidden. -->
<script lang="ts">
	import type { Label } from '@boardapp/shared';
	import LabelChip from './LabelChip.svelte';

	let {
		all,
		selected,
		onchange,
		oncreate,
		disabled = false
	}: { all: Label[]; selected: string[]; onchange: (names: string[]) => void; oncreate?: (name: string) => Promise<void> | void; disabled?: boolean } = $props();

	let q = $state('');
	let open = $state(false);
	const visible = $derived(all.filter((l) => !l.name.startsWith('component:') && l.name !== 'flagged'));
	const matches = $derived(visible.filter((l) => !selected.includes(l.name) && l.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8));
	const exact = $derived(all.some((l) => l.name.toLowerCase() === q.trim().toLowerCase()));
	const byName = (n: string) => all.find((l) => l.name === n) ?? { name: n, color: 'ededed' };

	async function add(name: string) {
		if (!name.trim()) return;
		if (!all.some((l) => l.name === name) && oncreate) await oncreate(name);
		onchange([...selected, name]);
		q = '';
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			if (matches[0] && matches[0].name.toLowerCase().startsWith(q.trim().toLowerCase())) add(matches[0].name);
			else if (q.trim() && oncreate) add(q.trim());
		} else if (e.key === 'Backspace' && !q && selected.length) onchange(selected.slice(0, -1));
		else if (e.key === 'Escape' && open) {
			e.stopPropagation();
			open = false;
		}
	}
</script>

<div class="relative">
	<div class="flex min-h-8 flex-wrap items-center gap-1 rounded-sm border border-line-strong bg-raised px-1.5 py-1">
		{#each selected.filter((n) => n !== 'flagged' && !n.startsWith('component:')) as n (n)}
			<LabelChip label={byName(n)} onremove={disabled ? undefined : () => onchange(selected.filter((x) => x !== n))} />
		{/each}
		{#if !disabled}
			<input
				class="min-w-24 flex-1 bg-transparent text-base outline-none"
				placeholder={selected.length ? '' : 'Add labels'}
				aria-label="Add a label"
				bind:value={q}
				onfocus={() => (open = true)}
				onblur={() => setTimeout(() => (open = false), 150)}
				onkeydown={onkey}
			/>
		{/if}
	</div>
	{#if open && (matches.length || (q.trim() && !exact && oncreate))}
		<ul class="z-dropdown absolute top-full right-0 left-0 mt-1 rounded-md border border-line bg-raised py-1 shadow-overlay" role="listbox">
			{#each matches as l (l.name)}
				<li>
					<button type="button" class="menu-item" onmousedown={(e) => e.preventDefault()} onclick={() => add(l.name)}><LabelChip label={l} /></button>
				</li>
			{/each}
			{#if q.trim() && !exact && oncreate}
				<li>
					<button type="button" class="menu-item" onmousedown={(e) => e.preventDefault()} onclick={() => add(q.trim())}>Create label “{q.trim()}”</button>
				</li>
			{/if}
		</ul>
	{/if}
</div>
