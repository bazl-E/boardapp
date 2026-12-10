<!-- Time report (row 189): work logged in the space, per person and per sprint (the sprint of the item the time was
     logged on), with a sprint filter and a CSV export of the entries. Read from the items with time logged. -->
<script lang="ts">
	import type { SpaceDetail } from '@boardapp/shared';
	import { formatDuration, timeReport, timeReportCsv } from '@boardapp/shared';
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { download } from './export';
	import { Download, RefreshCw } from '@lucide/svelte';

	let { sid, space }: { sid: string; space: SpaceDetail } = $props();

	const q = createQuery(() => ({ queryKey: ['time-report', sid], queryFn: () => api('GET /spaces/:sid/worklog', { params: { sid } }), staleTime: 60_000 }));
	/** '' = every sprint, '-' = items in no sprint, else a sprint id. */
	let sprint = $state('');
	const sprintName = (id: string | null) => (id ? (space.sprints.find((s) => s.id === id)?.title ?? 'Removed sprint') : 'No sprint');
	const entries = $derived((q.data?.entries ?? []).filter((e) => sprint === '' || (sprint === '-' ? e.sprintId === null : e.sprintId === sprint)));
	const report = $derived(timeReport(entries, sprintName));
	const hours = (m: number) => Math.round((m / 60) * 100) / 100;

	function exportCsv() {
		const part = sprint === '' ? 'all-sprints' : sprint === '-' ? 'no-sprint' : sprintName(sprint).toLowerCase().replace(/[^a-z0-9]+/g, '-');
		download(`${space.key}-time-report-${part}.csv`, timeReportCsv(entries, sprintName), 'text/csv;charset=utf-8');
	}
</script>

<section class="flex flex-col gap-4" aria-label="Time report" data-testid="time-report">
	<div class="no-print flex flex-wrap items-center gap-2" role="toolbar" aria-label="Time report filters">
		<label class="flex items-center gap-1.5 text-sm">
			<span class="text-muted">Sprint</span>
			<select class="input h-8 py-0" bind:value={sprint} data-testid="time-sprint">
				<option value="">All sprints</option>
				{#each space.sprints as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
				<option value="-">No sprint</option>
			</select>
		</label>
		<span class="flex-1"></span>
		<button type="button" class="btn btn-subtle btn-sm" onclick={() => q.refetch()} disabled={q.isFetching}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
		<button type="button" class="btn btn-secondary btn-sm" onclick={exportCsv} disabled={!entries.length}><Download size={14} aria-hidden="true" /> Export CSV</button>
	</div>

	{#if q.isPending}
		<div class="skeleton h-24"></div>
	{:else if q.isError}
		<p class="text-sm text-danger-text" role="alert">Could not read the work log. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if !entries.length}
		<div class="rounded-md border border-dashed border-line p-6 text-sm" data-testid="time-report-empty">
			<p class="font-semibold">No time logged{sprint ? ' for this choice' : ' yet'}</p>
			<p class="text-muted">People log time from a work item: Log time in its Details, or the Work log tab in Activity.</p>
		</div>
	{:else}
		{#if q.data?.partial}<p class="text-sm text-muted" role="status">Some items or entries could not be read (very large space or many comments): the numbers may be low.</p>{/if}
		<p class="text-sm"><span class="font-semibold" data-testid="time-total">{formatDuration(report.total)}</span> logged in {entries.length} {entries.length === 1 ? 'entry' : 'entries'}.</p>
		<div class="grid gap-4 md:grid-cols-2">
			<div class="overflow-x-auto rounded-md border border-line">
				<table class="w-full text-sm" data-testid="time-by-person">
					<caption class="px-3 py-2 text-left font-semibold">By person</caption>
					<thead class="text-muted"><tr><th scope="col" class="px-3 py-1.5 text-left font-normal">Person</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Time</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Hours</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Entries</th></tr></thead>
					<tbody>
						{#each report.people as p (p.key)}
							<tr class="border-t border-line"><th scope="row" class="px-3 py-1.5 text-left font-normal">{p.label}</th><td class="px-3 py-1.5 text-right">{formatDuration(p.minutes)}</td><td class="px-3 py-1.5 text-right">{hours(p.minutes)}</td><td class="px-3 py-1.5 text-right">{p.entries}</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
			<div class="overflow-x-auto rounded-md border border-line">
				<table class="w-full text-sm" data-testid="time-by-sprint">
					<caption class="px-3 py-2 text-left font-semibold">By sprint</caption>
					<thead class="text-muted"><tr><th scope="col" class="px-3 py-1.5 text-left font-normal">Sprint</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Time</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Hours</th><th scope="col" class="px-3 py-1.5 text-right font-normal">Entries</th></tr></thead>
					<tbody>
						{#each report.sprints as p (p.key)}
							<tr class="border-t border-line"><th scope="row" class="px-3 py-1.5 text-left font-normal">{p.label}</th><td class="px-3 py-1.5 text-right">{formatDuration(p.minutes)}</td><td class="px-3 py-1.5 text-right">{hours(p.minutes)}</td><td class="px-3 py-1.5 text-right">{p.entries}</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
		{#if report.people.length > 1 && report.sprints.length > 1}
			<div class="overflow-x-auto rounded-md border border-line">
				<table class="w-full text-sm" data-testid="time-matrix">
					<caption class="px-3 py-2 text-left font-semibold">Hours per person and sprint</caption>
					<thead class="text-muted">
						<tr><th scope="col" class="px-3 py-1.5 text-left font-normal">Person</th>{#each report.sprints as s (s.key)}<th scope="col" class="px-3 py-1.5 text-right font-normal">{s.label}</th>{/each}</tr>
					</thead>
					<tbody>
						{#each report.people as p (p.key)}
							<tr class="border-t border-line"><th scope="row" class="px-3 py-1.5 text-left font-normal">{p.label}</th>{#each report.sprints as s (s.key)}<td class="px-3 py-1.5 text-right">{hours(report.cell(p.key, s.key)) || ''}</td>{/each}</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
</section>
