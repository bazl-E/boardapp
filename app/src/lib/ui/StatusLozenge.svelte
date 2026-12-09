<script lang="ts">
	import type { StatusOption } from '@boardapp/shared';

	let { status, size = 'sm' }: { status: StatusOption | undefined | null; size?: 'sm' | 'md' } = $props();
	const cls = $derived(
		!status
			? 'bg-status-todo-bg text-status-todo-text'
			: status.category === 'done'
				? 'bg-status-done-bg text-status-done-text'
				: status.category === 'inprogress'
					? 'bg-status-progress-bg text-status-progress-text'
					: 'bg-status-todo-bg text-status-todo-text'
	);
</script>

<span class="inline-flex items-center gap-1 whitespace-nowrap rounded-xs px-1.5 font-semibold {cls} {size === 'md' ? 'h-7 text-sm' : 'h-5 text-xs'}">
	<svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
		{#if status?.category === 'done'}
			<circle cx="4" cy="4" r="4" fill="currentColor" /><path d="M2.3 4.1l1.1 1.1 2.3-2.4" stroke="var(--ba-bg)" stroke-width="1.1" fill="none" />
		{:else if status?.category === 'inprogress'}
			<circle cx="4" cy="4" r="3.4" fill="none" stroke="currentColor" stroke-width="1.2" /><path d="M4 .6a3.4 3.4 0 010 6.8z" fill="currentColor" />
		{:else}
			<circle cx="4" cy="4" r="3.4" fill="none" stroke="currentColor" stroke-width="1.2" />
		{/if}
	</svg>
	{status?.name ?? 'No status'}
</span>
