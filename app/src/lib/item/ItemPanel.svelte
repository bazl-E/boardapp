<!-- Side panel for a work item (full screen on phones). Esc closes it. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import ItemView from './ItemView.svelte';
	import { X } from '@lucide/svelte';

	let { sid, item, onclose }: { sid: string; item: Item | undefined; onclose: () => void } = $props();

	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
		const t = e.target as HTMLElement;
		if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
		onclose();
	}
</script>

<svelte:window onkeydown={onKey} />

<aside
	class="w-panel z-panel fixed top-[var(--ba-size-topbar)] right-0 bottom-0 flex flex-col border-l border-line bg-raised shadow-panel max-md:inset-0 max-md:w-full"
	aria-label={item ? `${item.key} details` : 'Work item'}
>
	{#if item}
		{#key item.id}
			<ItemView {sid} iid={item.id} preview={item} {onclose} />
		{/key}
	{:else}
		<div class="flex items-center justify-end p-2"><button class="icon-btn" aria-label="Close" onclick={onclose}><X size={18} /></button></div>
		<div class="p-6">
			<h2 class="mb-2 text-lg">Work item not found</h2>
			<p class="text-muted">It may have been deleted or moved to another space.</p>
		</div>
	{/if}
</aside>
