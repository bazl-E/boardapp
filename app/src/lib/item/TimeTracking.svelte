<!-- Time tracking in Details (row 189): a bar of time logged and time remaining against the original estimate, the
     estimate editable inline ("1d 4h"), and Log time. The numbers come from the item's Project fields (hours). -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import { formatDuration, parseDuration, timeBar } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { Clock } from '@lucide/svelte';
	import LogWorkDialog from './LogWorkDialog.svelte';
	import { applyWorklogWrite, itemTime, timeFieldIds } from './worklog';

	let { sid, item, canEdit }: { sid: string; item: Item; canEdit: boolean } = $props();

	const qc = useQueryClient();
	const uid = $props.id();
	const fieldsQ = createQuery(() => ({ queryKey: ['custom-fields', sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }), staleTime: 300_000 }));
	const ids = $derived(timeFieldIds(fieldsQ.data?.fields ?? []));
	const missing = $derived(!!fieldsQ.data && !(ids.estimate && ids.spent && ids.remaining));
	const t = $derived(itemTime(item, ids));
	const bar = $derived(timeBar(t));
	const remaining = $derived(t.remaining ?? (t.estimate !== null ? Math.max(0, t.estimate - (t.spent ?? 0)) : null));

	let draft = $state('');
	let editing = $state(false);
	let problem = $state('');
	function startEdit() {
		draft = t.estimate === null ? '' : formatDuration(t.estimate);
		problem = '';
		editing = true;
		queueMicrotask(() => document.getElementById(`${uid}-est`)?.focus());
	}
	async function saveEstimate() {
		if (!editing) return;
		const text = draft.trim();
		const minutes = text === '' ? null : parseDuration(text);
		if (text !== '' && minutes === null) {
			problem = 'Enter a time like 1d 4h, or leave it empty for no estimate.';
			return;
		}
		editing = false;
		if (minutes === t.estimate) return;
		try {
			const out = await api('PUT /items/:iid/estimate', { params: { iid: item.id }, body: { sid, minutes } });
			applyWorklogWrite(qc, sid, item.id, out, ids);
			qc.invalidateQueries({ queryKey: ['custom-fields', sid] });
			toast(minutes === null ? 'Estimate cleared' : `Estimate set to ${formatDuration(minutes)}`);
		} catch (e) {
			toastError(e, 'Could not save the estimate');
		}
	}
	function keys(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			saveEstimate();
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			editing = false;
		}
	}
	let logOpen = $state(false);
</script>

<div class="col-span-2 flex flex-col gap-1.5 border-t border-line pt-3" data-testid="time-tracking" data-field="time">
	<div class="flex items-center gap-2">
		<span class="field-label text-muted">Time tracking</span>
		<span class="flex-1"></span>
		{#if canEdit}<button class="btn btn-subtle btn-sm" onclick={() => (logOpen = true)}><Clock size={14} /> Log time</button>{/if}
	</div>
	<div class="flex h-2 w-full overflow-hidden rounded-pill bg-sunken" aria-hidden="true" data-testid="time-bar">
		<span class="h-full {bar.over ? 'bg-warning' : 'bg-accent'}" style="width: {Math.round(bar.logged * 100)}%"></span>
		<span class="h-full bg-line-strong" style="width: {Math.round(bar.left * 100)}%"></span>
	</div>
	<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
		<span data-testid="time-logged">{t.spent ? formatDuration(t.spent) : 'No time'} logged</span>
		<span data-testid="time-remaining">{remaining === null ? 'No estimate' : `${formatDuration(remaining)} remaining`}</span>
	</div>
	<p class="sr-only">{t.spent ? formatDuration(t.spent) : 'No time'} logged, {remaining === null ? 'no estimate' : `${formatDuration(remaining)} remaining`}{bar.over ? ', more than the original estimate' : ''}.</p>
	<div class="flex items-center gap-2 text-sm">
		<label for="{uid}-est" class="text-muted">Original estimate</label>
		{#if editing}
			<input id="{uid}-est" class="input h-7 w-28 text-sm" placeholder="1d 4h" bind:value={draft} onkeydown={keys} onblur={saveEstimate} aria-invalid={!!problem} aria-describedby={problem ? `${uid}-problem` : undefined} />
		{:else}
			<button id="{uid}-est" class="rounded-xs px-1 hover:bg-hover disabled:hover:bg-transparent" disabled={!canEdit} aria-label={`Original estimate: ${t.estimate === null ? 'none' : formatDuration(t.estimate)}. ${canEdit ? 'Change it' : ''}`} onclick={startEdit}>
				{t.estimate === null ? 'None' : formatDuration(t.estimate)}
			</button>
		{/if}
	</div>
	{#if problem}<p id="{uid}-problem" class="text-xs text-danger-text" role="alert">{problem}</p>{/if}
	{#if !canEdit}
		<p class="text-xs text-muted">Logging time and changing the estimate need write access to this space.</p>
	{:else if missing}
		<p class="text-xs text-muted">The time fields are added to the space's GitHub Project the first time someone logs work or sets an estimate.</p>
	{/if}
	{#if canEdit}
		<LogWorkDialog bind:open={logOpen} {sid} iid={item.id} itemKey={item.key} {ids} {remaining} missingFields={missing} />
	{/if}
</div>
