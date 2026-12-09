<!-- Priority: signal bars. The number of filled bars is the priority, so it reads without colour. -->
<script lang="ts">
	import type { Priority } from '@boardapp/shared';
	import { priorityRole } from '#lib/board.js';

	let { priority, all, size = 16 }: { priority: Priority | undefined | null; all: Priority[]; size?: number } = $props();
	const role = $derived(priority ? priorityRole(priority, all) : null);
	const filled = $derived(role === 'highest' ? 4 : role === 'high' ? 3 : role === 'medium' ? 2 : role === 'low' ? 1 : 0);
	const color = $derived(
		role === 'highest'
			? 'text-priority-highest'
			: role === 'high'
				? 'text-priority-high'
				: role === 'medium'
					? 'text-priority-medium'
					: role === 'low'
						? 'text-priority-low'
						: 'text-priority-lowest'
	);
	const heights = [4, 7, 10, 13];
</script>

{#if priority}
	<svg width={size} height={size} viewBox="0 0 16 16" class="shrink-0 {color}" role="img" aria-label={`Priority: ${priority.name}`}>
		<title>Priority: {priority.name}</title>
		{#if role === 'lowest'}
			<rect x="4" y="12.5" width="8" height="2" rx="1" fill="currentColor" />
		{:else}
			{#each heights as h, i (i)}
				<rect x={1.75 + i * 4} y={14.5 - h} width="2.5" height={h} rx="1" fill={i < filled ? 'currentColor' : 'var(--ba-priority-track)'} />
			{/each}
		{/if}
	</svg>
{/if}
