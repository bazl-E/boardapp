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
</script>

<svelte:document onclick={onDoc} onkeydown={onKey} />

<div class="relative" bind:this={root}>
	<button type="button" class={triggerClass} aria-haspopup="menu" aria-expanded={open} aria-label={label} onclick={() => (open = !open)}>
		{@render trigger()}
	</button>
	{#if open}
		<div
			role="menu"
			class="z-dropdown absolute top-full mt-1 max-h-96 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay {width} {align === 'right' ? 'right-0' : 'left-0'}"
		>
			{@render children(close)}
		</div>
	{/if}
</div>
