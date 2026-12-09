<!-- Split a work item: a new item that copies the chosen fields, related to this one, in the sprint you pick. -->
<script lang="ts">
	import type { Item, ItemDetail, SpaceDetail } from '@boardapp/shared';
	import Modal from '$lib/ui/Modal.svelte';
	import { copyItem, type CopyParts } from './itemOps';

	let { open = $bindable(false), sid, space, item, ondone }: { open?: boolean; sid: string; space: SpaceDetail; item: Item & Partial<Pick<ItemDetail, 'body'>>; ondone: (created: Item) => void } = $props();

	let title = $state('');
	let parts = $state<Omit<CopyParts, 'sprint'>>({ type: true, body: false, labels: true, assignees: false, priority: true, points: false, due: false, parent: true });
	let sprint = $state('');
	let busy = $state(false);
	let error = $state('');
	$effect(() => {
		if (open) {
			title = `${item.title} (part 2)`;
			sprint = item.sprintId ?? '';
			error = '';
		}
	});
	const sprints = $derived(space.sprints.filter((s) => s.state !== 'closed'));
	const CHOICES: [keyof typeof parts, string][] = [
		['type', 'Work type'],
		['body', 'Description'],
		['labels', 'Labels and components'],
		['assignees', 'Assignees'],
		['priority', 'Priority'],
		['points', 'Story points'],
		['due', 'Due date'],
		['parent', 'Parent']
	];

	async function submit() {
		const t = title.trim();
		if (!t || busy) return;
		busy = true;
		error = '';
		try {
			const created = await copyItem(sid, item, t, { ...parts, sprint: sprint || null });
			open = false;
			ondone(created);
		} catch (e) {
			error = (e as Error).message || 'Could not split the item';
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={`Split ${item.key}`} width="max-w-lg">
	<form id="split-form" class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), submit())}>
		<label class="block">
			<span class="field-label">Summary of the new item</span>
			<input class="input" bind:value={title} maxlength="256" required />
		</label>
		<fieldset class="flex flex-col gap-1">
			<legend class="field-label">Copy these fields</legend>
			<div class="grid grid-cols-2 gap-1">
				{#each CHOICES as [k, label] (k)}
					<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={parts[k]} /> {label}</label>
				{/each}
			</div>
		</fieldset>
		<label class="block">
			<span class="field-label">Sprint for the new item</span>
			<select class="input" bind:value={sprint}>
				<option value="">Backlog</option>
				{#each sprints as s (s.id)}<option value={s.id}>{s.title}{s.state === 'active' ? ' (active)' : ''}</option>{/each}
			</select>
		</label>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
	</form>
	{#snippet footer()}
		<button class="btn btn-primary" type="submit" form="split-form" disabled={busy || !title.trim()}>{busy ? 'Splitting…' : 'Split'}</button>
		<button class="btn btn-subtle" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
