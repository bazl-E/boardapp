<!-- Clone with options (row 190): the copy's summary, plus what else it takes along. The copy always keeps the
     work type, description, labels, assignees and fields, and links to the original (relates to, clones). -->
<script lang="ts">
	import type { Attachment, Comment, Item, ItemDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import Modal from '#lib/ui/Modal.svelte';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { cloneDefaults, cloneItem, type CloneOptions } from './itemOps';
	import { setRel } from './itemRels';

	let {
		open = $bindable(false),
		sid,
		item,
		detail,
		all,
		comments,
		attachments,
		sprintName,
		ondone
	}: {
		open?: boolean;
		sid: string;
		item: Item;
		detail: ItemDetail | undefined;
		all: Item[];
		comments: Comment[];
		attachments: Attachment[];
		sprintName: string | null;
		ondone: (created: Item) => void;
	} = $props();

	const qc = useQueryClient();
	let o = $state<CloneOptions>(cloneDefaults(''));
	let busy = $state(false);
	$effect(() => {
		if (open) o = cloneDefaults(item.title);
	});

	async function run(e: SubmitEvent) {
		e.preventDefault();
		if (!detail || busy || !o.title.trim()) return;
		busy = true;
		try {
			const r = await cloneItem(sid, item, detail, o, { all, comments, attachments, addRel: (a, kind, b) => setRel(qc, sid, a, kind, b, 'add') });
			await setRel(qc, sid, r.item, 'clones', item, 'add').catch(() => undefined);
			open = false;
			if (r.failed.length) toast(`Cloned as ${r.item.key}, but could not copy the ${r.failed.join(', ')}`, 'error');
			ondone(r.item);
		} catch (err) {
			toastError(err, 'Could not clone');
		} finally {
			busy = false;
		}
	}
	const boxes = $derived<[keyof CloneOptions, string, number | null][]>([
		['attachments', 'Attachments', attachments.length],
		['children', 'Sub-tasks', detail?.children.length ?? 0],
		['links', 'Links', detail ? detail.blockedBy.length + detail.blocking.length : 0],
		['comments', 'Comments', comments.length]
	]);
</script>

<Modal bind:open title={`Clone ${item.key}`} width="max-w-lg">
	<form id="clone-form" class="flex flex-col gap-3" onsubmit={run}>
		<label class="flex flex-col gap-1 text-sm">
			<span class="field-label">Summary</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={o.title} maxlength="256" required autofocus />
		</label>
		<fieldset class="flex flex-col gap-1.5">
			<legend class="field-label mb-1">Include</legend>
			{#each boxes as [k, label, n] (k)}
				<label class="flex items-center gap-2 text-sm {n === 0 ? 'text-muted' : ''}">
					<input type="checkbox" bind:checked={o[k] as boolean} disabled={n === 0} />
					{label}{n !== null ? ` (${n})` : ''}
				</label>
			{/each}
			<label class="flex items-center gap-2 text-sm {item.sprintId ? '' : 'text-muted'}">
				<input type="checkbox" bind:checked={o.sprint} disabled={!item.sprintId} />
				Sprint{sprintName ? ` (${sprintName})` : ''}
			</label>
		</fieldset>
		<p class="text-xs text-muted">The copy keeps the work type, description, labels, assignees and fields, and is linked to {item.key}. Copied comments name their author without notifying anyone.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-primary" type="submit" form="clone-form" disabled={busy || !detail || !o.title.trim()}>{busy ? 'Cloning…' : 'Clone'}</button>
		<button class="btn btn-subtle" type="button" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
