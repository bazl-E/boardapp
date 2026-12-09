<script lang="ts">
	import type { Label } from '@boardapp/shared';
	import { X } from '@lucide/svelte';

	let { label, onremove, size = 'sm' }: { label: Label; onremove?: () => void; size?: 'sm' | 'md' } = $props();
	const valid = $derived(/^[0-9a-fA-F]{6}$/.test(label.color));
</script>

<span
	class="label-chip inline-flex max-w-40 items-center gap-1 rounded-xs px-1.5 text-xs font-medium {size === 'md' ? 'h-6' : 'h-5'} {valid ? '' : 'bg-label-bg text-label-text'}"
	style={valid ? `--label:#${label.color}` : ''}
	class:has-color={valid}
>
	{#if valid}<span class="dot" aria-hidden="true"></span>{/if}
	<span class="truncate">{label.name}</span>
	{#if onremove}
		<button type="button" class="-mr-1 rounded-xs text-muted hover:text-fg" aria-label={`Remove label ${label.name}`} onclick={onremove}><X size={12} /></button>
	{/if}
</span>

<style>
	.has-color {
		background: color-mix(in srgb, var(--label) 20%, var(--ba-surface-raised));
		border: 1px solid color-mix(in srgb, var(--label) 50%, var(--ba-surface-raised));
		color: var(--ba-text);
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		flex: none;
		background: var(--label);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ba-text) 25%, transparent);
	}
</style>
