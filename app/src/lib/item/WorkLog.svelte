<!-- The Work log tab of Activity (row 91): who logged how much time, when the work started and the note; edit and
     delete for the person's own entries (space admins: any entry); an empty state with Log time; Recount for admins. -->
<script lang="ts">
	import type { WorklogEntry } from '@boardapp/shared';
	import { formatDuration, shortDate, totalsMatch } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { timeAgo } from '#lib/board.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { Clock } from '@lucide/svelte';
	import LogWorkDialog from './LogWorkDialog.svelte';
	import { sortByTime, type ActivityOrder } from './history';
	import { applyWorklogWrite, worklogKey, type TimeIds } from './worklog';

	let { sid, iid, itemKey, ids, order }: { sid: string; iid: string; itemKey: string; ids: TimeIds; order: ActivityOrder } = $props();

	const qc = useQueryClient();
	const q = createQuery(() => ({ queryKey: worklogKey(iid), queryFn: () => api('GET /items/:iid/worklog', { params: { iid }, query: { sid } }) }));
	const data = $derived(q.data);
	const entries = $derived(sortByTime((data?.entries ?? []).map((e) => ({ ...e, at: e.createdAt })), order));
	const year = new Date().getFullYear();
	const missing = $derived(!!data && !(data.fields.spent && data.fields.remaining && data.fields.estimate));
	const mismatch = $derived(
		!!data && !totalsMatch({ spent: data.totals.spent === null ? null : data.totals.spent / 60, remaining: data.totals.remaining === null ? null : data.totals.remaining / 60 }, data.counted)
	);

	let dialogOpen = $state(false);
	let editing = $state<WorklogEntry | null>(null);
	function logNew() {
		editing = null;
		dialogOpen = true;
	}
	function edit(e: WorklogEntry) {
		editing = e;
		dialogOpen = true;
	}
	async function remove(e: WorklogEntry) {
		const ok = await confirmDialog({
			title: 'Delete this work log entry?',
			message: `${formatDuration(e.minutes)} logged by ${e.author?.login ?? 'someone'} on ${shortDate(e.started, year)}. The time comes off Time spent and goes back to Remaining. The comment on GitHub is deleted.`,
			confirmLabel: 'Delete entry',
			tone: 'danger'
		});
		if (!ok) return;
		try {
			const out = await api('DELETE /items/:iid/worklog/:cid', { params: { iid, cid: e.id }, query: { sid } });
			applyWorklogWrite(qc, sid, iid, out, ids);
			toast('Work log entry deleted');
		} catch (err) {
			toastError(err, 'Could not delete the entry');
		}
	}
	let recounting = $state(false);
	async function recountNow() {
		recounting = true;
		try {
			const out = await api('POST /items/:iid/worklog/recount', { params: { iid }, body: { sid } });
			applyWorklogWrite(qc, sid, iid, out, ids);
			toast(out.recounted ? 'Time totals recounted from the work log' : 'The time totals already match the work log');
		} catch (err) {
			toastError(err, 'Could not recount');
		} finally {
			recounting = false;
		}
	}
</script>

<div data-testid="work-log">
	{#if q.isPending}
		<div class="skeleton h-12"></div>
	{:else if q.isError}
		<p class="text-sm text-danger-text">Could not load the work log. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if data}
		<div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
			{#if data.canLog}<button class="btn btn-secondary btn-sm" onclick={logNew}><Clock size={14} /> Log time</button>{/if}
			<span class="text-muted" data-testid="work-log-totals">
				{formatDuration(data.counted.spent)} logged{#if data.counted.remaining !== null}, {formatDuration(data.counted.remaining)} remaining{/if}{#if data.totals.estimate !== null}, estimate {formatDuration(data.totals.estimate)}{/if}
			</span>
			<span class="flex-1"></span>
			{#if data.canAdmin && entries.length}
				<button class="btn btn-subtle btn-sm" onclick={recountNow} disabled={recounting} title="Write Time spent and Remaining again, counted from the entries below">{recounting ? 'Recounting…' : 'Recount'}</button>
			{/if}
		</div>
		{#if mismatch && entries.length}
			<p class="mb-3 rounded-sm bg-warning-subtle px-2 py-1.5 text-sm text-warning-text" role="status">
				The time fields on the GitHub Project do not match these entries (someone may have changed them on github.com). {data.canAdmin ? 'Recount to fix them.' : 'They are fixed the next time someone logs work, or a space admin can recount.'}
			</p>
		{/if}
		{#if !data.canLog}
			<p class="mb-3 text-sm text-muted">You can read the work log. Logging time needs write access to this space.</p>
		{:else if missing}
			<p class="mb-3 text-sm text-muted">The first time someone logs work, the Original estimate, Time spent and Remaining fields are added to the space's GitHub Project.</p>
		{/if}
		{#if !entries.length}
			<div class="flex flex-col items-start gap-2 rounded-md border border-dashed border-line p-4 text-sm" data-testid="work-log-empty">
				<p class="font-semibold">No work logged yet</p>
				<p class="text-muted">Log the time you spend on {itemKey} to see it here, in the time tracking bar and in the time report.</p>
				{#if data.canLog}<button class="btn btn-primary btn-sm" onclick={logNew}><Clock size={14} /> Log time</button>{/if}
			</div>
		{:else}
			<ul class="flex flex-col gap-3" aria-label="Work log entries">
				{#each entries as e (e.id)}
					<li class="flex gap-2" data-testid="work-log-entry">
						<Avatar user={e.author} size={32} />
						<div class="min-w-0 flex-1 text-sm">
							<div>
								<span class="font-semibold">{e.author?.login ?? 'Someone'}</span> logged <span class="font-semibold">{formatDuration(e.minutes)}</span>
								<span class="text-muted">for {shortDate(e.started, year)}</span>
								<span class="text-muted" title={e.createdAt}>, {timeAgo(e.createdAt)}{e.updatedAt !== e.createdAt ? ' (edited)' : ''}</span>
							</div>
							{#if e.remaining !== null}<div class="text-xs text-muted">Remaining set to {formatDuration(e.remaining)}</div>{/if}
							{#if e.note}<p class="mt-0.5 break-words whitespace-pre-wrap">{e.note}</p>{/if}
							{#if e.canEdit && data.canLog}
								<div class="mt-1 flex gap-2 text-muted">
									<button class="hover:underline" aria-label={`Edit the entry of ${formatDuration(e.minutes)} by ${e.author?.login ?? 'someone'}`} onclick={() => edit(e)}>Edit</button>
									<button class="hover:underline" aria-label={`Delete the entry of ${formatDuration(e.minutes)} by ${e.author?.login ?? 'someone'}`} onclick={() => remove(e)}>Delete</button>
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
		<LogWorkDialog bind:open={dialogOpen} {sid} {iid} {itemKey} {ids} entry={editing} remaining={data.counted.remaining} missingFields={missing} />
	{/if}
</div>
