<!-- Transition screen: a workflow rule needs fields (resolution, assignee, comment) before a move. Mounted once in the
     root layout; opened by askTransition() from changeStatus() and moveItem() (transition.ts, actions.ts). -->
<script lang="ts">
	import type { TransitionInput } from '@boardapp/shared/workflow';
	import Modal from '#lib/ui/Modal.svelte';
	import { finishTransition, transitionScreen } from './transitionScreen.svelte';

	const ask = $derived(transitionScreen.ask);
	let resolution = $state<'' | 'completed' | 'not_planned'>('');
	let assignee = $state('');
	let comment = $state('');
	let open = $state(false);
	$effect(() => {
		if (ask) {
			resolution = '';
			assignee = '';
			comment = '';
			open = true;
		} else open = false;
	});
	const needs = (f: string) => !!ask?.fields.includes(f as never);
	const ready = $derived(!!ask && (!needs('resolution') || !!resolution) && (!needs('assignee') || !!assignee) && (!needs('comment') || !!comment.trim()));
	function submit(e?: Event) {
		e?.preventDefault();
		if (!ready) return;
		const out: TransitionInput = {};
		if (needs('resolution') && resolution) out.resolution = resolution;
		if (needs('assignee') && assignee) out.assignee = assignee;
		if (needs('comment')) out.comment = comment.trim();
		finishTransition(out);
	}
</script>

<Modal bind:open title={ask ? `Move ${ask.itemKey} to ${ask.toName}` : 'Move'} width="max-w-lg" onclose={() => finishTransition(null)}>
	{#if ask}
		<form id="transition-form" class="flex flex-col gap-3" onsubmit={submit}>
			<p class="text-sm text-muted">The workflow needs these before the move.</p>
			{#if needs('resolution')}
				<label class="block">
					<span class="field-label">Resolution</span>
					<select class="input" bind:value={resolution} required>
						<option value="">Choose…</option>
						<option value="completed">Done</option>
						<option value="not_planned">Won't do</option>
					</select>
				</label>
			{/if}
			{#if needs('assignee')}
				<label class="block">
					<span class="field-label">Assignee</span>
					<select class="input" bind:value={assignee} required>
						<option value="">Choose someone…</option>
						{#each ask.members.filter((m) => m.assignable !== false) as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
					</select>
				</label>
			{/if}
			{#if needs('comment')}
				<label class="block">
					<span class="field-label">Comment</span>
					<textarea class="input min-h-20 py-1.5" rows="3" bind:value={comment} required placeholder="Why is it moving?"></textarea>
				</label>
			{/if}
		</form>
	{/if}
	{#snippet footer()}
		<button class="btn btn-primary" type="submit" form="transition-form" disabled={!ready}>Move</button>
		<button class="btn btn-subtle" type="button" onclick={() => finishTransition(null)}>Cancel</button>
	{/snippet}
</Modal>
