<!-- Side panel for a work item (full screen on phones). Esc closes it. Drag the left edge (or focus it and use the
     arrow keys) to resize; the width is saved per person in this browser. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import ItemView from './ItemView.svelte';
	import { X } from '@lucide/svelte';
	import { ui } from '#lib/ui.svelte.js';
	import { clampWidth, keyResize, loadWidth, PANEL_MIN, panelWidthKey } from './panelWidth';

	let { sid, item, onclose }: { sid: string; item: Item | undefined; onclose: () => void } = $props();

	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
		const t = e.target as HTMLElement;
		if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
		onclose();
	}

	/* Resize (row 55). Phones (under 768 px) keep the full-screen panel. */
	let vw = $state(typeof window === 'undefined' ? 1280 : window.innerWidth);
	const login = $derived(ui.me?.user.login ?? '');
	let saved = $state<number | null>(null);
	$effect(() => {
		try {
			saved = loadWidth(localStorage.getItem(panelWidthKey(login)));
		} catch {
			saved = null;
		}
	});
	let aside: HTMLElement | undefined = $state();
	const desktop = $derived(vw >= 768);
	const width = $derived(saved === null ? null : clampWidth(saved, vw));
	function save(w: number) {
		saved = w;
		try {
			localStorage.setItem(panelWidthKey(login), String(w));
		} catch {
			/* private window: the width lasts until reload */
		}
	}
	let dragging = $state(false);
	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		e.preventDefault();
		dragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!dragging) return;
		saved = clampWidth(vw - e.clientX, vw);
	}
	function up() {
		if (!dragging) return;
		dragging = false;
		if (saved !== null) save(saved);
	}
	function key(e: KeyboardEvent) {
		const cur = width ?? aside?.getBoundingClientRect().width ?? PANEL_MIN;
		const next = keyResize(e.key, e.shiftKey, cur, vw);
		if (next === null) return;
		e.preventDefault();
		save(next);
	}
</script>

<svelte:window onkeydown={onKey} bind:innerWidth={vw} />

<aside
	bind:this={aside}
	class="w-panel z-panel fixed top-[var(--ba-size-topbar)] right-0 bottom-0 flex flex-col border-l border-line bg-raised shadow-panel max-md:inset-0 max-md:w-full {dragging ? 'select-none' : ''}"
	style={desktop && width !== null ? `width: ${width}px` : undefined}
	aria-label={item ? `${item.key} details` : 'Work item'}
	data-testid="item-panel"
>
	{#if desktop}
		<!-- A focusable separator with a value is the ARIA window splitter pattern (interactive), which Svelte does not know. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label="Resize the panel"
			aria-valuemin={PANEL_MIN}
			aria-valuemax={Math.floor(vw * 0.85)}
			aria-valuenow={Math.round(width ?? aside?.getBoundingClientRect().width ?? PANEL_MIN)}
			tabindex="0"
			class="group absolute top-0 bottom-0 -left-1.5 z-10 flex w-3 cursor-col-resize justify-center focus-visible:outline-none"
			onpointerdown={down}
			onpointermove={move}
			onpointerup={up}
			onpointercancel={up}
			onkeydown={key}
			ondblclick={() => {
				saved = null;
				try {
					localStorage.removeItem(panelWidthKey(login));
				} catch {
					/* storage blocked */
				}
			}}
			title="Drag to resize. Double-click to reset."
		>
			<span class="h-full w-0.5 bg-transparent group-hover:bg-accent group-focus-visible:bg-accent {dragging ? 'bg-accent' : ''}"></span>
		</div>
	{/if}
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
