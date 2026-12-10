<!--
	Rows 4 and 5: the board's inline composer, at the bottom of a column or between two cards. Summary plus work
	type, assignee and due date; Enter creates and keeps the composer open for the next item, Escape closes it.
-->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { tick } from 'svelte';
	import { CalendarDays, UserRound } from '@lucide/svelte';
	import type { ComposerDraft } from './composer';

	let {
		label,
		types,
		people,
		onsubmit,
		onclose
	}: {
		label: string;
		types: string[];
		people: User[];
		/** Creates the item; resolves false to keep the summary (the create failed). */
		onsubmit: (d: ComposerDraft) => Promise<boolean>;
		onclose: () => void;
	} = $props();
	let title = $state('');
	let type = $state('');
	let assignee = $state('');
	let due = $state('');
	let busy = $state(false);
	$effect(() => {
		if (!type || !types.includes(type)) type = types.includes('Task') ? 'Task' : (types[0] ?? 'Task');
	});
	let root: HTMLFormElement | undefined = $state();
	let input: HTMLInputElement | undefined = $state();

	async function submit(e?: Event) {
		e?.preventDefault();
		const t = title.trim();
		if (!t || busy) return;
		busy = true;
		const ok = await onsubmit({ title: t, type, assignee, due });
		busy = false;
		if (ok) title = '';
		await tick();
		input?.focus();
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			onclose();
		}
	}
	// Leaving the composer (focus moves outside) with nothing typed closes it.
	function out(e: FocusEvent) {
		const to = e.relatedTarget as Node | null;
		if (!title.trim() && !(to && root?.contains(to))) onclose();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form bind:this={root} class="flex flex-col gap-1.5 rounded-sm bg-raised p-2 shadow-raised" aria-label={label} onsubmit={submit} onkeydown={key} onfocusout={out}>
	<!-- svelte-ignore a11y_autofocus -->
	<input bind:this={input} class="input" placeholder="What needs doing?" aria-label={label} bind:value={title} autofocus maxlength="256" aria-busy={busy} />
	<div class="flex flex-wrap items-center gap-1">
		<select class="input h-7 w-auto py-0 text-xs" aria-label="Work type" bind:value={type}>
			{#each types as t (t)}<option value={t}>{t}</option>{/each}
		</select>
		<label class="flex items-center gap-1 text-xs text-muted">
			<UserRound size={12} aria-hidden="true" />
			<select class="input h-7 w-28 py-0 text-xs" aria-label="Assignee" bind:value={assignee}>
				<option value="">Unassigned</option>
				{#each people as p (p.login)}<option value={p.login}>{p.name ?? p.login}</option>{/each}
			</select>
		</label>
		<label class="flex items-center gap-1 text-xs text-muted">
			<CalendarDays size={12} aria-hidden="true" />
			<input type="date" class="input h-7 w-32 py-0 text-xs" aria-label="Due date" bind:value={due} />
		</label>
		<button class="btn btn-primary btn-sm ml-auto" disabled={!title.trim() || busy}>Create</button>
	</div>
</form>
