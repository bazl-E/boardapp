<!--
	S10: start a sprint, or edit one (same fields). Duration 1 to 4 weeks or custom. Start and end times, and
	"start and complete automatically" (row 165): the hourly job does it as the space's automation account, so the
	option needs one (Automation settings, "Run automation from GitHub events as me").
-->
<script lang="ts">
	import type { Sprint } from '@boardapp/shared';
	import { untrack } from 'svelte';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { addDays, sprintEnd, todayIso } from '#lib/board.js';
	import { errorText, toast } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { sprintAction } from './refresh';
	import { localParts, toIsoAt } from './times';

	let {
		open = $bindable(false),
		sid,
		sprint,
		mode,
		itemCount = 0,
		actor = null
	}: { open?: boolean; sid: string; sprint: Sprint; mode: 'start' | 'edit'; itemCount?: number; actor?: string | null } = $props();
	const qc = useQueryClient();
	let name = $state('');
	let duration = $state('2');
	let start = $state('');
	let end = $state('');
	let startTime = $state('');
	let endTime = $state('');
	let auto = $state(false);
	let goal = $state('');
	let busy = $state(false);
	let error = $state('');
	// A future sprint being edited can start and complete automatically; a running one (or one starting now) only completes.
	const autoStarts = $derived(mode === 'edit' && sprint.state === 'future');
	const autoLabel = $derived(autoStarts ? 'Start and complete automatically' : 'Complete automatically at the end time');

	// Fill the form when the dialog opens (or opens on another sprint). Only `open` and the sprint id are
	// tracked: reading the form fields here made every edit of the start date re-run the reset (BUG-04),
	// and a space refetch while the dialog is open must not wipe what was typed either.
	// A re-run for the same sprint (a refetch hands in a new object) keeps the form and the error.
	let filledFor = '';
	$effect(() => {
		if (!open) {
			filledFor = '';
			return;
		}
		const key = `${mode}:${sprint.id}`;
		if (key === filledFor) return;
		filledFor = key;
		untrack(() => {
			// Like Jira, a sprint starts today by default (the Worker moves closed sprints out of the way).
			const s = mode === 'start' ? todayIso() : sprint.startDate;
			name = sprint.title;
			start = s;
			duration = sprint.duration % 7 === 0 && sprint.duration <= 28 ? String(sprint.duration / 7) : 'custom';
			end = sprintEnd({ startDate: s, duration: sprint.duration });
			startTime = sprint.startAt && mode === 'edit' ? localParts(sprint.startAt).time : '';
			endTime = sprint.endAt ? localParts(sprint.endAt).time : '';
			auto = !!sprint.auto && !!actor;
			goal = sprint.goal ?? '';
			error = '';
		});
	});
	function recompute() {
		if (duration !== 'custom' && start) end = addDays(start, Number(duration) * 7 - 1);
	}
	function toggleAuto(on: boolean) {
		auto = on;
		// Times are needed for the automatic run: offer the usual working hours.
		if (on && autoStarts && !startTime) startTime = '09:00';
		if (on && !endTime) endTime = '17:00';
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!name.trim()) return (error = 'Give the sprint a name.');
		if (!start || !end || end < start) return (error = 'The end date must be on or after the start date.');
		if (auto && ((autoStarts && !startTime) || !endTime)) return (error = autoStarts ? 'Set a start and an end time to start and complete automatically.' : 'Set an end time to complete automatically.');
		const startAt = startTime ? toIsoAt(start, startTime) : null;
		const endAt = endTime ? toIsoAt(end, endTime) : null;
		if (startAt && endAt && endAt <= startAt) return (error = 'The end time must be after the start time.');
		busy = true;
		error = '';
		const times = { startAt, endAt, ...(actor || !auto ? { auto } : {}) };
		const body = { name: name.trim(), start, end, goal: goal || null, ...times };
		const params = { sid, spid: sprint.id };
		try {
			const r = await sprintAction(qc, sid, () =>
				mode === 'start' ? api('POST /spaces/:sid/sprints/:spid/start', { params, body }) : api('PATCH /spaces/:sid/sprints/:spid', { params, body })
			);
			// On failure the server's reason stays in the dialog (which stays open) so the dates can be fixed.
			if (!r.ok) return (error = errorText(r.error));
			toast(mode === 'start' ? `${name} started` : 'Sprint saved', 'success');
			open = false;
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={mode === 'start' ? 'Start sprint' : 'Edit sprint'}>
	<form id="sprint-form" class="flex flex-col gap-3" onsubmit={submit}>
		{#if mode === 'start'}<p class="text-sm text-muted">{itemCount} {itemCount === 1 ? 'item' : 'items'} will be in this sprint.</p>{/if}
		<label><span class="field-label">Sprint name</span><input class="input" bind:value={name} /></label>
		<label>
			<span class="field-label">Duration</span>
			<select class="input" bind:value={duration} onchange={recompute}>
				<option value="1">1 week</option>
				<option value="2">2 weeks</option>
				<option value="3">3 weeks</option>
				<option value="4">4 weeks</option>
				<option value="custom">Custom</option>
			</select>
		</label>
		<div class="grid grid-cols-2 gap-3">
			<label><span class="field-label">Start date</span><input class="input" type="date" bind:value={start} onchange={recompute} /></label>
			<label><span class="field-label">End date</span><input class="input" type="date" bind:value={end} disabled={duration !== 'custom'} /></label>
			<label><span class="field-label">Start time (optional)</span><input class="input" type="time" bind:value={startTime} /></label>
			<label><span class="field-label">End time (optional)</span><input class="input" type="time" bind:value={endTime} /></label>
		</div>
		<div class="flex flex-col gap-1">
			<label class="flex items-center gap-2 text-sm"><input type="checkbox" checked={auto} disabled={!actor} onchange={(e) => toggleAuto(e.currentTarget.checked)} />{autoLabel}</label>
			{#if actor}
				<p class="text-xs text-muted" id="auto-hint">Runs within the hour after the set time, as {actor} (the space's automation account). Open work moves to the backlog when it completes.</p>
			{:else}
				<p class="text-xs text-muted" id="auto-hint" data-testid="auto-needs-actor">Automatic start and complete needs an automation account: a space admin turns on "Run automation from GitHub events as me" in the space's Automation settings.</p>
			{/if}
		</div>
		<label><span class="field-label">Sprint goal</span><textarea class="textarea" rows="3" bind:value={goal} placeholder="What should this sprint achieve?"></textarea></label>
		{#if error}<p class="text-sm text-danger-text" role="alert">{error}</p>{/if}
	</form>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="sprint-form" disabled={busy}>{busy ? 'Saving…' : mode === 'start' ? 'Start' : 'Save'}</button>
	{/snippet}
</Modal>
