<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import { ui } from '#lib/ui.svelte.js';
	import { setShortcutsEnabled, shortcuts } from './shortcuts.svelte';

	const rows: [string, string][] = [
		['c', 'Create a work item'],
		['/', 'Search'],
		['j', 'Next work item (board and backlog)'],
		['k', 'Previous work item (board and backlog)'],
		['i', 'Assign the open item to me'],
		['a', 'Assign the open item'],
		['m', 'Comment on the open item'],
		['.', 'Actions for the open item'],
		['w', 'Watch or stop watching the open item'],
		['l', 'Edit labels of the open item'],
		['p', 'Change priority of the open item (wins over the board p)'],
		['s', 'Change status of the open item'],
		['Shift P', 'Change the parent of the open item'],
		['Shift S', 'Change the sprint of the open item'],
		['Shift D', 'Change the due date of the open item'],
		['o', 'Open the selected item as a full page (board and backlog)'],
		['e', 'Edit story points of the selected item (board and backlog)'],
		['n', 'First item of the next column or sprint'],
		['p', 'First item of the previous column or sprint (when no item is open)'],
		['-', 'Collapse or expand all swimlanes on the board'],
		['?', 'Show this list'],
		['Ctrl K', 'Command palette (Cmd K on a Mac)'],
		['Esc', 'Close the panel or dialog']
	];
</script>

<Modal bind:open={ui.shortcutsOpen} title="Keyboard shortcuts" width="max-w-sm">
	<ul class="flex flex-col gap-2">
		{#each rows as [k, d] (d)}
			<li class="flex items-center justify-between">
				<span>{d}</span>
				<kbd class="rounded-xs border border-line border-b-line-strong bg-btn-secondary px-1 font-mono text-xs">{k}</kbd>
			</li>
		{/each}
	</ul>
	<label class="mt-4 flex items-center gap-2 border-t border-line pt-3 text-sm">
		<input type="checkbox" checked={shortcuts.enabled} onchange={(e) => setShortcutsEnabled(e.currentTarget.checked)} />
		Single-key shortcuts on
	</label>
	<p class="mt-1 text-xs text-muted">Turn them off if they clash with your screen reader or keyboard tools. Ctrl or Cmd shortcuts keep working.</p>
</Modal>
