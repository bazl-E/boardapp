<!-- Delete a work item (row 194): the person types "delete" to confirm, or archives it instead (which can be
     undone). Deleting removes the GitHub issue too. -->
<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';

	let {
		open = $bindable(false),
		itemKey,
		children = 0,
		ondelete,
		onarchive
	}: { open?: boolean; itemKey: string; children?: number; ondelete: () => Promise<void> | void; onarchive: () => Promise<void> | void } = $props();

	const uid = $props.id();
	let typed = $state('');
	let busy = $state(false);
	const ready = $derived(typed.trim().toLowerCase() === 'delete');
	$effect(() => {
		if (open) typed = '';
	});
	async function act(fn: () => Promise<void> | void) {
		if (busy) return;
		busy = true;
		try {
			await fn();
			open = false;
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={`Delete ${itemKey}?`} width="max-w-md">
	<form id="{uid}-form" class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), ready && act(ondelete))}>
		<p class="text-sm">This deletes the GitHub issue, its comments and its history. It cannot be undone.{children ? ` Its ${children} sub-task${children === 1 ? '' : 's'} stay, without a parent.` : ''}</p>
		<p class="text-sm">Archive it instead to hide it from the board and backlog; you can restore it later.</p>
		<label class="flex flex-col gap-1 text-sm">
			<span>Type <strong>delete</strong> to confirm</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={typed} autocomplete="off" autofocus aria-describedby="{uid}-hint" />
			<span id="{uid}-hint" class="sr-only">The Delete button turns on when the box says delete.</span>
		</label>
	</form>
	{#snippet footer()}
		<button class="btn btn-danger" type="submit" form="{uid}-form" disabled={!ready || busy}>Delete</button>
		<button class="btn btn-secondary" type="button" disabled={busy} onclick={() => act(onarchive)}>Archive instead</button>
		<button class="btn btn-subtle" type="button" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
