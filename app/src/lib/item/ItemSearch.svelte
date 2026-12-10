<!-- Pick a work item of the space by key or title. -->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { Item } from '@boardapp/shared';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';

	let { items, exclude = [], onselect, placeholder = 'Search by key or title' }: { items: Item[]; exclude?: string[]; onselect: (it: Item) => void; placeholder?: string } = $props();
	let q = $state('');
	const res = $derived.by(() => {
		const s = q.trim().toLowerCase();
		if (!s) return [];
		return items.filter((i) => !exclude.includes(i.id) && (i.key.toLowerCase().includes(s) || i.title.toLowerCase().includes(s))).slice(0, 8);
	});
</script>

<div class="relative">
	<!-- svelte-ignore a11y_autofocus -->
	<input class="input" {placeholder} aria-label={placeholder} bind:value={q} autofocus />
	{#if res.length}
		<ul class="z-dropdown absolute top-full right-0 left-0 mt-1 rounded-md border border-line bg-raised py-1 shadow-overlay">
			{#each res as it (it.id)}
				<li>
					<button
						type="button"
						class="menu-item"
						onclick={() => {
							onselect(it);
							q = '';
						}}
					>
						<TypeIcon type={it.type} label={false} /><ItemKey itemKey={it.key} /><span class="truncate">{it.title}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
