<!-- A small dropdown: click the trigger, click outside or press Escape to close. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		trigger,
		children,
		align = 'left',
		triggerClass = '',
		width = 'w-56',
		open = $bindable(false)
	}: {
		label: string;
		trigger: Snippet;
		children: Snippet<[() => void]>;
		align?: 'left' | 'right';
		triggerClass?: string;
		width?: string;
		open?: boolean;
	} = $props();
	let root: HTMLDivElement | undefined = $state();

	function onDoc(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			open = false;
			(root?.querySelector('button') as HTMLButtonElement | null)?.focus();
		}
	}
	const close = () => (open = false);
	// Keep the open menu inside the viewport (8px gutter): a right-aligned menu near the left edge, or a wide one on a phone.
	let panel: HTMLDivElement | undefined = $state();
	let shift = $state(0);
	$effect(() => {
		if (!open || !panel) return void (shift = 0);
		const r = panel.getBoundingClientRect();
		const left = r.left - shift;
		const right = r.right - shift;
		shift = left < 8 ? 8 - left : right > window.innerWidth - 8 ? Math.max(8 - left, window.innerWidth - 8 - right) : 0;
	});
</script>

<svelte:document onclick={onDoc} onkeydown={onKey} />

<div class="relative" bind:this={root}>
	<button type="button" class={triggerClass} aria-haspopup="menu" aria-expanded={open} aria-label={label} onclick={() => (open = !open)}>
		{@render trigger()}
	</button>
	{#if open}
		<div
			bind:this={panel}
			style:translate={shift ? `${shift}px 0` : undefined}
			role="menu"
			class="motion-pop z-dropdown absolute top-full mt-1 max-h-96 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay {width} {align === 'right' ? 'right-0' : 'left-0'}"
		>
			{@render children(close)}
		</div>
	{/if}
</div>
