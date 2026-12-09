<script lang="ts">
	import Modal from '$lib/ui/Modal.svelte';
	import { ui } from '$lib/ui.svelte';

	const rows: [string, string][] = [
		['c', 'Create a work item'],
		['/', 'Search'],
		['j', 'Next work item (board and backlog)'],
		['k', 'Previous work item (board and backlog)'],
		['i', 'Assign the open item to me'],
		['a', 'Assign the open item'],
		['m', 'Comment on the open item'],
		['.', 'Actions for the open item'],
		['?', 'Show this list'],
		['Esc', 'Close the panel or dialog']
	];
</script>

<Modal bind:open={ui.shortcutsOpen} title="Keyboard shortcuts" width="max-w-sm">
	<ul class="flex flex-col gap-2">
		{#each rows as [k, d] (k)}
			<li class="flex items-center justify-between">
				<span>{d}</span>
				<kbd class="rounded-xs border border-line border-b-line-strong bg-btn-secondary px-1 font-mono text-xs">{k}</kbd>
			</li>
		{/each}
	</ul>
</Modal>
