<!-- Log work (row 189): time spent ("2h 30m"), the date the work started, what happens to the remaining time
     (reduce it by the time logged, or set it), and a note. Also edits an existing entry. Each entry is saved as a
     comment on the GitHub issue; the Time spent and Remaining fields are recounted from all entries. -->
<script lang="ts">
	import type { WorklogEntry } from '@boardapp/shared';
	import { formatDuration, MAX_NOTE, parseDuration } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { applyWorklogWrite, checkLogForm, todayLocal, type LogForm, type TimeIds } from './worklog';

	let {
		open = $bindable(false),
		sid,
		iid,
		itemKey,
		ids,
		entry = null,
		remaining = null,
		missingFields = false
	}: {
		open?: boolean;
		sid: string;
		iid: string;
		itemKey: string;
		ids: TimeIds;
		/** The entry to edit; null logs a new one. */
		entry?: WorklogEntry | null;
		/** Remaining time now (minutes), shown next to "Reduce automatically". */
		remaining?: number | null;
		/** The space's Project has no time fields yet: this entry creates them. */
		missingFields?: boolean;
	} = $props();

	const uid = $props.id();
	const qc = useQueryClient();
	let form = $state<LogForm>({ spent: '', started: todayLocal(), mode: 'auto', remaining: '', note: '' });
	let problem = $state<{ field: string; error: string } | null>(null);
	let busy = $state(false);

	$effect(() => {
		if (!open) return;
		problem = null;
		form = entry
			? { spent: formatDuration(entry.minutes), started: entry.started, mode: entry.remaining === null ? 'auto' : 'set', remaining: entry.remaining === null ? '' : formatDuration(entry.remaining), note: entry.note }
			: { spent: '', started: todayLocal(), mode: 'auto', remaining: '', note: '' };
	});

	const preview = $derived(parseDuration(form.spent));
	const after = $derived(remaining !== null && preview !== null ? Math.max(0, remaining - preview + (entry?.minutes ?? 0)) : null);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		const c = checkLogForm(form);
		if (!c.ok) {
			problem = c;
			queueMicrotask(() => document.getElementById(`${uid}-${c.field}`)?.focus());
			return;
		}
		problem = null;
		busy = true;
		try {
			const body = { sid, minutes: c.minutes, started: c.started, remaining: c.remaining, note: c.note };
			const out = entry
				? await api('PATCH /items/:iid/worklog/:cid', { params: { iid, cid: entry.id }, body })
				: await api('POST /items/:iid/worklog', { params: { iid }, body });
			applyWorklogWrite(qc, sid, iid, out, ids);
			open = false;
			const what = entry ? 'Work log entry saved' : `Logged ${formatDuration(c.minutes)} on ${itemKey}`;
			toast(out.recounted ? `${what}. The time totals did not match the work log and were recounted.` : what, 'success');
		} catch (err) {
			toastError(err, entry ? 'Could not save the entry' : 'Could not log the work');
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={entry ? `Edit work log entry on ${itemKey}` : `Log work on ${itemKey}`} width="max-w-md">
	<form id="{uid}-form" class="flex flex-col gap-3" onsubmit={submit} novalidate data-testid="log-work-form">
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Time spent</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				id="{uid}-spent"
				class="input"
				autocomplete="off"
				autofocus
				placeholder="2h 30m"
				bind:value={form.spent}
				aria-invalid={problem?.field === 'spent'}
				aria-describedby="{uid}-spent-help{problem?.field === 'spent' ? ` ${uid}-problem` : ''}"
			/>
			<span id="{uid}-spent-help" class="text-xs text-muted">Use w (weeks), d (days), h (hours) and m (minutes). A day is 8 hours, a week 5 days.{#if preview !== null && form.spent.trim() !== formatDuration(preview)} Reads as {formatDuration(preview)}.{/if}</span>
		</label>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Date started</span>
			<input id="{uid}-started" class="input" type="date" bind:value={form.started} aria-invalid={problem?.field === 'started'} />
		</label>
		<fieldset class="flex flex-col gap-1.5 text-sm">
			<legend class="mb-1 font-semibold">Remaining time</legend>
			<label class="flex items-center gap-2">
				<input type="radio" name="{uid}-mode" value="auto" bind:group={form.mode} />
				<span>Reduce automatically{#if after !== null} (to {formatDuration(after)}){/if}</span>
			</label>
			<label class="flex flex-wrap items-center gap-2">
				<input type="radio" name="{uid}-mode" value="set" bind:group={form.mode} />
				<span>Set to</span>
			</label>
			{#if form.mode === 'set'}
				<input
					id="{uid}-remaining"
					class="input ml-6 w-40"
					autocomplete="off"
					placeholder="1d 4h"
					aria-label="Remaining time"
					bind:value={form.remaining}
					aria-invalid={problem?.field === 'remaining'}
				/>
			{/if}
		</fieldset>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Note <span class="font-normal text-muted">(optional)</span></span>
			<textarea class="input min-h-16 py-1.5" rows="2" maxlength={MAX_NOTE} bind:value={form.note} placeholder="What did you work on?"></textarea>
		</label>
		{#if problem}<p id="{uid}-problem" class="text-sm text-danger-text" role="alert">{problem.error}</p>{/if}
		<p class="text-xs text-muted">
			The entry is saved as a comment on the GitHub issue{missingFields ? '. This first entry also adds the Original estimate, Time spent and Remaining fields to the space\'s GitHub Project' : ''}.
		</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-primary" type="submit" form="{uid}-form" disabled={busy}>{busy ? 'Saving…' : entry ? 'Save' : 'Log work'}</button>
		<button class="btn btn-subtle" type="button" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
