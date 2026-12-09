<!-- Right-click menu for cards and rows: opens at the pointer, closes on a click outside, Escape or scroll. -->
<script module lang="ts">
	export interface CtxItem {
		label: string;
		onclick: () => void;
		danger?: boolean;
		disabled?: boolean;
		separator?: boolean;
	}
</script>

<script lang="ts">
	let { x, y, label, items, onclose }: { x: number; y: number; label: string; items: CtxItem[]; onclose: () => void } = $props();
	let el: HTMLDivElement | undefined = $state();
	// Keep it on screen.
	const pos = $derived.by(() => {
		const w = 224;
		const h = items.length * 32 + 8;
		const vw = typeof window === 'undefined' ? 1024 : window.innerWidth;
		const vh = typeof window === 'undefined' ? 768 : window.innerHeight;
		return { left: Math.max(4, Math.min(x, vw - w - 4)), top: Math.max(4, Math.min(y, vh - h - 4)) };
	});
	$effect(() => {
		el?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
	});
	function onDoc(e: MouseEvent) {
		if (el && !el.contains(e.target as Node)) onclose();
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const all = [...(el?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
			const i = all.indexOf(document.activeElement as HTMLButtonElement);
			all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
		}
	}
</script>

<svelte:document onmousedown={onDoc} onkeydown={onKey} />
<svelte:window onscroll={onclose} onresize={onclose} />

<div bind:this={el} role="menu" aria-label={label} class="z-dropdown fixed w-56 rounded-md border border-line bg-raised py-1 shadow-overlay" style="left:{pos.left}px;top:{pos.top}px">
	{#each items as it, i (i)}
		{#if it.separator}<div class="my-1 border-t border-line"></div>{/if}
		<button
			role="menuitem"
			class="menu-item w-full {it.danger ? 'text-danger-text' : ''}"
			disabled={it.disabled}
			onclick={() => {
				onclose();
				it.onclick();
			}}>{it.label}</button
		>
	{/each}
</div>
