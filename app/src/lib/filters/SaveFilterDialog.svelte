<!-- Save the current search or board filter as a personal filter, with a description and the people who may run or change it. -->
<script lang="ts">
	import { ApiRequestError } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import LoginList from './LoginList.svelte';
	import { isBoardFilter, savedFiltersKey } from './saved';

	let { open = $bindable(false), query, spaceId = null }: { open?: boolean; query: string; spaceId?: string | null } = $props();
	const qc = useQueryClient();
	let name = $state('');
	let description = $state('');
	let starred = $state(true);
	let viewers = $state<string[]>([]);
	let editors = $state<string[]>([]);
	let busy = $state(false);
	let nameError = $state('');

	$effect(() => {
		if (open) {
			name = '';
			description = '';
			starred = true;
			viewers = [];
			editors = [];
			nameError = '';
		}
	});

	async function save(e?: SubmitEvent) {
		e?.preventDefault();
		if (!name.trim()) {
			nameError = 'Give the filter a name.';
			return;
		}
		busy = true;
		try {
			await api('POST /filters', { body: { name: name.trim(), query, spaceId, starred, description: description.trim() || null, viewers, editors } });
			await qc.invalidateQueries({ queryKey: savedFiltersKey });
			toast(`Saved "${name.trim()}"`, 'success');
			open = false;
		} catch (err) {
			if (err instanceof ApiRequestError && err.status === 409) nameError = 'You already have a filter with that name.';
			else toastError(err, 'Could not save the filter');
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title="Save filter">
	<form id="save-filter" class="flex flex-col gap-3" onsubmit={save}>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Name</span>
			<input class="input" bind:value={name} maxlength="120" aria-invalid={!!nameError} aria-describedby={nameError ? 'save-filter-err' : undefined} oninput={() => (nameError = '')} />
			{#if nameError}<span id="save-filter-err" class="text-xs text-danger-text">{nameError}</span>{/if}
		</label>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Description <span class="font-normal text-muted">(optional)</span></span>
			<textarea class="input h-auto min-h-16 py-1" bind:value={description} maxlength="500" rows="2"></textarea>
		</label>
		<div class="text-sm">
			<span class="font-semibold">{isBoardFilter({ query }) ? 'Board filters' : 'Query'}</span>
			<code class="mt-1 block overflow-x-auto rounded-sm bg-code-bg px-2 py-1 font-mono text-xs whitespace-pre">{query}</code>
		</div>
		<LoginList label="Viewers (can run it)" bind:value={viewers} />
		<LoginList label="Editors (can also change it)" bind:value={editors} />
		<p class="-mt-1 text-xs text-muted">Only you can delete it or change who it is shared with. To share it with a whole space, use Share on the Filters page.</p>
		<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={starred} /> Star it (shows in the sidebar)</label>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="save-filter" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
	{/snippet}
</Modal>
