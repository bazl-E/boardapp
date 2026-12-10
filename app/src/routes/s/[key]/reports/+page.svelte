<!-- Reports: filters in a chip row, summary tiles, charts over the space's history, and exports (CSV, ZIP, print). -->
<script lang="ts">
	import type { ItemHistory } from '@boardapp/shared/reports/history';
	import {
		avgTimeInStatus,
		createdVsResolved,
		cumulativeFlow,
		days1,
		factsFor,
		filterItems,
		ME,
		NONE,
		RANGE_PRESETS,
		resolveRange,
		sprintStats,
		statusBreakdown,
		summarize,
		workload,
		FILTER_KEYS,
		type FilterClause,
		type FilterKey,
		type RangePreset
	} from '@boardapp/shared/reports/aggregate';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { toastError } from '#lib/toast.svelte.js';
	import { cachedHistory, forgetHistory, loadHistory } from '#lib/reports/history.js';
	import { decodeState, encodeState, FILTER_LABELS, statusColors, type ReportState } from '#lib/reports/state.js';
	import { defaultBurndownSprint, sprintBurndown, type BurndownUnit } from '@boardapp/shared/reports/burndown';
	import { workingDaysOf } from '@boardapp/shared/reports/workdays';
	import BurndownChart from '#lib/reports/BurndownChart.svelte';
	import Dashboards from '#lib/reports/Dashboards.svelte';
	import TimeReport from '#lib/reports/TimeReport.svelte';
	import { buildCsv, buildZip, download, EXPORTS, type ExportInput } from '#lib/reports/export.js';
	import FilterChip from '#lib/reports/FilterChip.svelte';
	import ChartCard from '#lib/reports/ChartCard.svelte';
	import BarChart from '#lib/reports/BarChart.svelte';
	import TimeChart from '#lib/reports/TimeChart.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { Download, Printer, RefreshCw, RotateCcw } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const space = $derived(ctx.space);
	const me = $derived(ui.me?.user.login ?? null);
	// The latest choice wins while its navigation is still running, so quick changes in a row all stick.
	let pending = $state<ReportState | null>(null);
	const rs = $derived(pending ?? decodeState(page.url.searchParams));
	// Overview (fixed charts), Dashboards (configurable, `?view=dashboards`) or Time (work logged, `?view=time`).
	const view = $derived(page.url.searchParams.get('view') === 'dashboards' ? 'dashboards' : page.url.searchParams.get('view') === 'time' ? 'time' : 'overview');

	/* ---- history ---- */
	let history = $state<ItemHistory[] | null>(null);
	let loaded = $state(0);
	let loadError = $state<string | null>(null);
	let loadingFor = '';
	$effect(() => {
		const sid = ctx.sid;
		if (!sid || loadingFor === sid) return;
		loadingFor = sid;
		start(sid);
	});
	async function start(sid: string) {
		history = cachedHistory(sid);
		if (history) return;
		loaded = 0;
		loadError = null;
		try {
			history = await loadHistory(sid, (n) => (loaded = n));
		} catch (e) {
			loadError = (e as Error).message || 'Could not load the history';
			toastError(e);
		}
	}
	function reload() {
		if (!ctx.sid) return;
		forgetHistory(ctx.sid);
		history = null;
		void start(ctx.sid);
	}
	const total = $derived(ctx.items?.length ?? 0);

	/* ---- filter state in the URL ---- */
	function setState(next: ReportState) {
		const sp = encodeState(next);
		pending = next;
		void goto(sp.size ? `?${sp}` : page.url.pathname, { replace: true, reset: false }).finally(() => {
			if (pending === next) pending = null;
		});
	}
	const setFilter = (k: FilterKey, c: FilterClause | undefined) => setState({ ...rs, filters: { ...rs.filters, [k]: c } });
	const setRange = (r: RangePreset) => {
		const cur = range;
		setState({ ...rs, range: r, ...(r === 'custom' ? { from: rs.from ?? cur.from, to: rs.to ?? cur.to } : { from: undefined, to: undefined }) });
	};
	const isDefault = $derived(encodeState(rs).size === 0);

	/* ---- data ---- */
	const now = Date.now();
	const range = $derived(resolveRange(rs.range, space?.sprints ?? [], now, { from: rs.from, to: rs.to }));
	const histMap = $derived(new Map<string, ItemHistory>((history ?? []).map((h: ItemHistory) => [h.id, h])));
	const all = $derived(ctx.items ?? []);
	const scoped = $derived(filterItems(all, rs.filters, me));
	// Working days (board settings): cycle time and the burndown count working time only.
	const wd = $derived(workingDaysOf(space?.config));
	const hasWd = $derived(!!space?.config.workingDays);
	const facts = $derived(space ? factsFor(scoped, histMap, space.statuses, now, space.config.workingDays) : new Map());
	const summary = $derived(space ? summarize(scoped, facts, space.statuses, range) : null);
	const breakdown = $derived(space ? statusBreakdown(scoped, space.statuses) : []);
	const load = $derived(workload(scoped));
	const cvr = $derived(createdVsResolved(scoped, facts, range));
	const flow = $derived(cumulativeFlow(scoped, facts, range));
	const sprintRows = $derived(space ? sprintStats(scoped, facts, space.statuses, space.sprints) : []);
	const timeIn = $derived(space ? avgTimeInStatus(scoped, facts, space.statuses) : []);
	const colors = $derived(statusColors(space?.statuses ?? []));

	/* ---- sprint burndown ---- */
	const startedSprints = $derived((space?.sprints ?? []).filter((s) => s.state !== 'future').sort((a, b) => b.startDate.localeCompare(a.startDate)));
	let bdSprintId = $state<string | null>(null);
	let bdUnitPick = $state<BurndownUnit | null>(null);
	const bdUnit = $derived<BurndownUnit>(bdUnitPick ?? (space?.config.boards[0]?.estimation === 'points' ? 'points' : 'count'));
	const bdSprint = $derived(startedSprints.find((s) => s.id === bdSprintId) ?? (space ? defaultBurndownSprint(space.sprints, now) : null));
	// The burndown keeps every filter but Sprint (the picker chooses the sprint).
	const bdItems = $derived(filterItems(all, { ...rs.filters, sprint: undefined }, me));
	const bdFacts = $derived(space ? factsFor(bdItems, histMap, space.statuses, now, space.config.workingDays) : new Map());
	const burndown = $derived(space && bdSprint ? sprintBurndown(bdSprint, bdItems, bdFacts, wd, now, bdUnit) : null);
	const statusSeries = $derived([...(space?.statuses ?? []).map((s) => ({ key: s.id, name: s.name, color: colors.get(s.id)! })), { key: NONE, name: 'No status', color: colors.get(NONE)! }]);
	const usedStatusSeries = $derived(statusSeries.filter((s) => s.key !== NONE || scoped.some((i) => !i.statusId)));
	const nameOfUser = (login: string | null) => (login == null ? 'Unassigned' : login === me ? `${login} (you)` : login);

	/* ---- filter options ---- */
	const people = $derived([...new Set(all.flatMap((i) => i.assignees.map((a) => a.login)))].sort());
	const options = $derived<Record<FilterKey, { value: string; label: string }[]>>({
		sprint: [...(space?.sprints ?? []).map((s) => ({ value: s.id, label: s.title })), { value: NONE, label: 'No sprint' }],
		type: [...new Set(all.map((i) => i.type).filter((t): t is string => !!t))].sort().map((t) => ({ value: t, label: t })),
		assignee: [{ value: ME, label: 'Current user' }, { value: NONE, label: 'Unassigned' }, ...people.map((p) => ({ value: p, label: p }))],
		status: (space?.statuses ?? []).map((s) => ({ value: s.id, label: s.name })),
		priority: [...(space?.priorities ?? []).map((p) => ({ value: p.id, label: p.name })), { value: NONE, label: 'No priority' }],
		label: [...new Set(all.flatMap((i) => i.labels.map((l) => l.name)))].sort().map((l) => ({ value: l, label: l }))
	});

	/* ---- export ---- */
	const exportInput = (): ExportInput => ({ key: ctx.key, range, space: space!, items: scoped, facts, status: breakdown, workload: load, sprints: sprintRows, flow, burndown });
	const exportItems = $derived([
		...EXPORTS.filter((e) => e.kind !== 'burndown' || burndown).map((e) => ({
			label: e.label,
			onSelect: () => {
				const f = buildCsv(e.kind, exportInput());
				download(f.name, f.text, 'text/csv;charset=utf-8');
			}
		})),
		{
			label: 'All files (ZIP)',
			onSelect: () => {
				const z = buildZip(exportInput());
				download(z.name, z.bytes, 'application/zip');
			}
		},
		{ label: 'Print or save as PDF', onSelect: () => window.print() }
	]);
	const ready = $derived(!!space && !!history && !ctx.itemsLoading);
	const fmtRange = (r: { from: string; to: string }) => {
		const f = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
		return `${f(r.from)} to ${f(r.to)}`;
	};
</script>

<svelte:head><title>Reports · {ctx.key}</title></svelte:head>

<div class="reports mx-auto flex w-full max-w-[1200px] flex-col gap-4 overflow-auto p-4 max-sm:px-4" data-testid="reports">
	<div class="flex flex-wrap items-center gap-2">
		<h1 class="text-lg font-semibold">Reports</h1>
		<nav class="no-print flex items-center gap-1" aria-label="Report views">
			<a href="?" class="view-tab" aria-current={view === 'overview' ? 'page' : undefined} data-sveltekit-replacestate data-sveltekit-reset="false">Overview</a>
			<a href="?view=dashboards" class="view-tab" aria-current={view === 'dashboards' ? 'page' : undefined} data-sveltekit-replacestate data-sveltekit-reset="false">Dashboards</a>
			<a href="?view=time" class="view-tab" aria-current={view === 'time' ? 'page' : undefined} data-sveltekit-replacestate data-sveltekit-reset="false">Time</a>
		</nav>
		{#if view === 'overview'}<span class="text-sm text-muted" data-testid="report-range">{fmtRange(range)}</span>{/if}
		<div class="no-print ml-auto flex items-center gap-2" class:hidden={view !== 'overview'}>
			<button type="button" class="btn btn-subtle btn-sm" onclick={reload} disabled={!history} title="Read the history from GitHub again">
				<RefreshCw size={14} aria-hidden="true" /> Refresh
			</button>
			{#if ready}
				<Menu label="Export" align="right" triggerClass="btn btn-secondary btn-sm" width="w-64">
					{#snippet trigger()}<Download size={14} aria-hidden="true" /> Export{/snippet}
					{#snippet children(close)}
						{#each exportItems as e (e.label)}
							<button type="button" role="menuitem" class="menu-item w-full text-left" onclick={() => (close(), e.onSelect())}>{e.label}</button>
						{/each}
					{/snippet}
				</Menu>
			{/if}
			<button type="button" class="btn btn-secondary btn-sm" onclick={() => window.print()} disabled={!ready}><Printer size={14} aria-hidden="true" /> Print</button>
		</div>
	</div>

	<!-- Filters -->
	<div class="no-print flex flex-wrap items-center gap-2" role="toolbar" aria-label="Report filters" class:hidden={view !== 'overview'}>
		<label class="flex items-center gap-1.5 text-sm">
			<span class="text-muted">Dates</span>
			<select class="input h-8 py-0" value={rs.range} onchange={(e) => setRange(e.currentTarget.value as RangePreset)} data-testid="range-select">
				{#each RANGE_PRESETS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
			</select>
		</label>
		{#if rs.range === 'custom'}
			<input type="date" class="input h-8 py-0" aria-label="From" value={range.from} onchange={(e) => e.currentTarget.value && setState({ ...rs, from: e.currentTarget.value, to: rs.to ?? range.to })} data-testid="range-from" />
			<input type="date" class="input h-8 py-0" aria-label="To" value={range.to} onchange={(e) => e.currentTarget.value && setState({ ...rs, to: e.currentTarget.value, from: rs.from ?? range.from })} data-testid="range-to" />
		{/if}
		{#each FILTER_KEYS as k (k)}
			<FilterChip id={k} label={FILTER_LABELS[k]} options={options[k]} clause={rs.filters[k]} onchange={(c) => setFilter(k, c)} />
		{/each}
		<button type="button" class="btn btn-subtle btn-sm" disabled={isDefault} onclick={() => setState({ range: '30d', filters: {} })} data-testid="reset-filters">
			<RotateCcw size={14} aria-hidden="true" /> Reset to default
		</button>
	</div>

	{#if view === 'time'}
		{#if space && ctx.sid}<TimeReport sid={ctx.sid} {space} />{/if}
	{:else if loadError}
		<div class="rounded-md border border-line p-4 text-sm" role="alert">
			Could not read the history: {loadError}. <button type="button" class="btn btn-secondary btn-sm" onclick={reload}>Try again</button>
		</div>
	{:else if !history || !space}
		<div class="rounded-md border border-line p-4" data-testid="history-progress">
			<p class="mb-2 text-sm">Reading the history of {total || 'the'} items from GitHub…</p>
			<div class="h-2 w-full overflow-hidden rounded-pill bg-sunken" role="progressbar" aria-label="History loaded" aria-valuemin="0" aria-valuemax={total || undefined} aria-valuenow={loaded}>
				<div class="h-full bg-accent transition-[width]" style="width:{total ? Math.min(100, (loaded / total) * 100) : 10}%"></div>
			</div>
			<p class="mt-1 text-xs text-muted">{loaded} of {total || '?'} items</p>
		</div>
	{:else if view === 'dashboards'}
		<Dashboards {space} items={all} {history} {me} admin={ctx.isAdmin} {now} />
	{:else if summary}
		<!-- Summary tiles -->
		<ul class="grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Summary">
			<li class="tile" data-testid="tile-scope"><span class="tile-label">Items in scope</span><span class="tile-value">{summary.inScope}</span></li>
			<li class="tile" data-testid="tile-created"><span class="tile-label">Created in period</span><span class="tile-value">{summary.created}</span></li>
			<li class="tile" data-testid="tile-completed"><span class="tile-label">Completed in period</span><span class="tile-value">{summary.completed}</span></li>
			<li class="tile" data-testid="tile-cycle">
				<span class="tile-label">Average cycle time</span>
				<span class="tile-value">{summary.avgCycleDays == null ? 'None' : `${days1(summary.avgCycleDays)} d`}</span>
			</li>
			<li class="tile" data-testid="tile-open">
				<span class="tile-label">Now by category</span>
				<span class="text-sm">To do <b class="tabular-nums">{summary.openByCategory.todo}</b> · In progress <b class="tabular-nums">{summary.openByCategory.inprogress}</b> · Done <b class="tabular-nums">{summary.openByCategory.done}</b></span>
			</li>
		</ul>
		{#if history.some((h: ItemHistory) => h.truncated)}
			<p class="text-xs text-muted">Some items have more than 100 history events; only their first 100 are counted.</p>
		{/if}

		<div class="grid gap-4 lg:grid-cols-2">
			<div class="lg:col-span-2">
				<ChartCard
					id="burndown"
					title="Sprint burndown"
					description={`Work left in ${bdSprint?.title ?? 'the sprint'} at the end of each ${hasWd ? 'working ' : ''}day, against an ideal line. Triangles mark work added after the sprint started.`}
					legend={[{ name: 'Remaining', color: 'var(--ba-danger)' }, { name: 'Ideal', color: 'var(--ba-text-muted)' }, { name: 'Scope added', color: 'var(--ba-warning)' }]}
					columns={['Day', bdUnit === 'points' ? 'Remaining points' : 'Remaining items', 'Ideal', 'Added', 'Done']}
					rows={(burndown?.points ?? []).map((p) => [p.day, p.remaining ?? '', p.ideal, p.added, p.done])}
					empty={!burndown}
					emptyText="No started sprint yet."
				>
					{#snippet actions()}
						<select class="input h-8 w-auto py-0" aria-label="Burndown sprint" value={bdSprint?.id ?? ''} onchange={(e) => (bdSprintId = e.currentTarget.value)} data-testid="burndown-sprint">
							{#each startedSprints as sp (sp.id)}<option value={sp.id}>{sp.title}</option>{/each}
						</select>
						<select class="input h-8 w-auto py-0" aria-label="Burndown unit" value={bdUnit} onchange={(e) => (bdUnitPick = e.currentTarget.value as BurndownUnit)} data-testid="burndown-unit">
							<option value="points">Story points</option>
							<option value="count">Work items</option>
						</select>
					{/snippet}
					{#if burndown}
						<p class="mb-1 text-sm" data-testid="burndown-summary">
							<b class="tabular-nums">{burndown.remaining}</b> of <b class="tabular-nums">{burndown.scope}</b> {bdUnit === 'points' ? 'points' : 'items'} left{burndown.scope !== burndown.initial ? `, ${Math.round((burndown.scope - burndown.initial) * 100) / 100} added after the start` : ''}
						</p>
						<BurndownChart data={burndown} label="Sprint burndown" />
					{/if}
				</ChartCard>
			</div>
			<ChartCard
				id="status"
				title="Status now"
				description="Items and story points in each status."
				columns={['Status', 'Items', 'Story points']}
				rows={breakdown.map((r) => [r.name, r.count, r.points])}
				empty={!scoped.length}
			>
				<BarChart label="Items per status" series={[{ key: 'n', name: 'Items', color: 'var(--ba-accent)' }]} rows={breakdown.map((r) => ({ label: r.name, values: { n: r.count } }))} />
			</ChartCard>

			<ChartCard
				id="workload"
				title="Workload by assignee"
				description="Items per status for each person. An item with two assignees counts for both."
				legend={usedStatusSeries}
				columns={['Assignee', ...usedStatusSeries.map((s) => s.name), 'Total']}
				rows={load.map((r) => [nameOfUser(r.login), ...usedStatusSeries.map((s) => r.byStatus[s.key] ?? 0), r.total])}
				empty={!scoped.length}
			>
				<BarChart label="Items per status for each assignee" series={usedStatusSeries} rows={load.map((r) => ({ label: nameOfUser(r.login), values: r.byStatus }))} />
			</ChartCard>

			<ChartCard
				id="created-resolved"
				title="Created and resolved"
				description="Items created and items finished each day."
				legend={[{ name: 'Created', color: 'var(--ba-priority-low)' }, { name: 'Resolved', color: 'var(--ba-success)' }]}
				columns={['Day', 'Created', 'Resolved']}
				rows={cvr.map((p) => [p.day, p.created, p.resolved])}
			>
				<TimeChart
					mode="line"
					label="Created and resolved items per day"
					days={cvr.map((p) => p.day)}
					series={[
						{ key: 'c', name: 'Created', color: 'var(--ba-priority-low)', values: cvr.map((p) => p.created) },
						{ key: 'r', name: 'Resolved', color: 'var(--ba-success)', values: cvr.map((p) => p.resolved) }
					]}
				/>
			</ChartCard>

			<ChartCard
				id="flow"
				title="Cumulative flow"
				description="How many items sat in each status at the end of every day."
				legend={usedStatusSeries}
				columns={['Day', ...usedStatusSeries.map((s) => s.name)]}
				rows={flow.map((p) => [p.day, ...usedStatusSeries.map((s) => p.counts[s.key] ?? 0)])}
			>
				<TimeChart mode="area" label="Items per status per day" days={flow.map((p) => p.day)} series={usedStatusSeries.map((s) => ({ ...s, values: flow.map((p) => p.counts[s.key] ?? 0) }))} />
			</ChartCard>

			<ChartCard
				id="velocity"
				title="Velocity per sprint"
				description="Story points finished in each sprint, against what the sprint holds."
				legend={[{ name: 'Completed', color: 'var(--ba-success)' }, { name: 'Not completed', color: 'var(--ba-priority-track)' }]}
				columns={['Sprint', 'Committed points', 'Completed points', 'Committed items', 'Completed items']}
				rows={sprintRows.map((r) => [r.title, r.committedPoints, r.completedPoints, r.committedCount, r.completedCount])}
				empty={!sprintRows.length}
			>
				<BarChart
					label="Completed and remaining story points per sprint"
					unit=" pts"
					series={[{ key: 'done', name: 'Completed', color: 'var(--ba-success)' }, { key: 'left', name: 'Not completed', color: 'var(--ba-priority-track)' }]}
					rows={sprintRows.map((r) => ({ label: r.title, values: { done: r.completedPoints, left: r.committedPoints - r.completedPoints } }))}
				/>
			</ChartCard>

			<ChartCard
				id="cycle"
				title="Cycle time per sprint"
				description="Average days from first in progress to done, for items finished in each sprint."
				columns={['Sprint', 'Average cycle time (days)', 'Completed items']}
				rows={sprintRows.map((r) => [r.title, days1(r.avgCycleDays) || 'None', r.completedCount])}
				empty={!sprintRows.length}
			>
				<BarChart label="Average cycle time per sprint in days" unit=" d" digits={1} series={[{ key: 'c', name: 'Cycle time', color: 'var(--ba-type-epic)' }]} rows={sprintRows.map((r) => ({ label: r.title, values: { c: r.avgCycleDays ?? 0 } }))} />
			</ChartCard>

			<ChartCard
				id="time-in-status"
				title="Average time in each status"
				description="Days per item, for the items that spent time in the status (time in the current status counts up to today)."
				columns={['Status', 'Average days', 'Items']}
				rows={timeIn.map((r) => [r.name, days1(r.avgDays), r.items])}
				empty={!scoped.length}
			>
				<BarChart label="Average days in each status" unit=" d" digits={1} series={[{ key: 'd', name: 'Days', color: 'var(--ba-priority-low)' }]} rows={timeIn.map((r) => ({ label: r.name, values: { d: r.avgDays } }))} />
			</ChartCard>
		</div>
	{/if}
</div>

<style>
	.view-tab {
		padding: 4px 10px;
		border-radius: var(--ba-radius-sm);
		font-size: var(--ba-text-sm);
		color: var(--ba-text-muted);
	}
	.view-tab:hover {
		background: var(--ba-surface-hover);
	}
	.view-tab[aria-current='page'] {
		background: var(--ba-accent-subtle);
		color: var(--ba-accent-text);
		font-weight: 600;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 12px 16px;
		border: 1px solid var(--ba-border);
		border-radius: var(--ba-radius-md);
		background: var(--ba-surface-raised);
	}
	.tile-label {
		font-size: var(--ba-text-xs);
		color: var(--ba-text-muted);
	}
	.tile-value {
		font-size: var(--ba-text-xl);
		line-height: var(--ba-text-xl-line);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	:global(.reports .chip) {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: var(--ba-size-control-md);
		padding: 0 10px;
		border: 1px solid var(--ba-border);
		border-radius: var(--ba-radius-pill);
		background: var(--ba-surface-raised);
		font-size: var(--ba-text-sm);
		font-weight: 500;
	}
	:global(.reports .chip:hover) {
		background: var(--ba-surface-hover);
	}
	:global(.reports .chip-on) {
		border-color: var(--ba-accent);
		background: var(--ba-accent-subtle);
		color: var(--ba-accent-text);
	}
	:global(.reports .chart-tip) {
		position: absolute;
		transform: translate(-50%, calc(-100% - 6px));
		z-index: var(--ba-z-tooltip);
		pointer-events: none;
		white-space: nowrap;
		padding: 6px 8px;
		border-radius: var(--ba-radius-sm);
		background: var(--ba-inverse-bg);
		color: var(--ba-inverse-text);
		font-size: var(--ba-text-xs);
		line-height: var(--ba-text-xs-line);
		box-shadow: var(--ba-shadow-overlay);
	}
	@media print {
		:global(header, nav, aside, .no-print) {
			display: none !important;
		}
		:global(.reports) {
			max-width: none;
			overflow: visible !important;
			padding: 0;
		}
		:global(.reports .report-card) {
			break-inside: avoid;
		}
		:global(.reports .print-table) {
			position: static !important;
			width: auto !important;
			height: auto !important;
			clip: auto !important;
			overflow: visible !important;
			max-height: none !important;
			white-space: normal !important;
		}
	}
</style>
