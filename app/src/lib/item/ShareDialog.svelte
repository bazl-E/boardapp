<!-- Share a work item with a person: posts a comment that @mentions them (GitHub and our inbox notify them). -->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { shareComment } from './shareText';

	let { open = $bindable(false), sid, iid, itemKey, members, me }: { open?: boolean; sid: string; iid: string; itemKey: string; members: User[]; me: string } = $props();
	const qc = useQueryClient();
	let who = $state('');
	let note = $state('');
	let busy = $state(false);
	let error = $state('');
	const people = $derived(members.filter((m) => m.login !== me));
	$effect(() => {
		if (open) {
			who = '';
			note = '';
			error = '';
		}
	});

	async function share() {
		if (!who || busy) return;
		busy = true;
		error = '';
		try {
			await api('POST /items/:iid/comments', { params: { iid }, body: { sid, body: shareComment(who, note) } });
			qc.invalidateQueries({ queryKey: qk.comments(iid) });
			open = false;
			toast(`Shared ${itemKey} with @${who}`, 'success');
		} catch (e) {
			error = (e as Error).message || 'Could not share';
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={`Share ${itemKey}`} width="max-w-md">
	<form id="share-form" class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), share())}>
		<label class="block">
			<span class="field-label">Person</span>
			<select class="input" bind:value={who} required>
				<option value="">Pick a person</option>
				{#each people as p (p.login)}<option value={p.login}>{p.name ? `${p.name} (@${p.login})` : `@${p.login}`}</option>{/each}
			</select>
		</label>
		<label class="block">
			<span class="field-label">Message (optional)</span>
			<textarea class="textarea" rows="3" bind:value={note} maxlength="2000"></textarea>
		</label>
		<p class="text-xs text-muted">This adds a comment that mentions them, so they get a notification.</p>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
	</form>
	{#snippet footer()}
		<button class="btn btn-primary" type="submit" form="share-form" disabled={!who || busy}>{busy ? 'Sharing…' : 'Share'}</button>
		<button class="btn btn-subtle" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
