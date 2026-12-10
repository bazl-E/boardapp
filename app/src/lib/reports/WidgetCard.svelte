<!-- One dashboard widget: its chart or table, and in edit mode the move, resize, settings and remove controls. -->
<script lang="ts">
	import { fold } from '#lib/ui/motion.js';
	import type { DashboardWidget, SavedFilter, SpaceDetail } from '@boardapp/shared';
	import { FILTER_KEYS, type FilterClause, type FilterKey } from '@boardapp/shared/reports/aggregate';
	import { TILE_LABELS, TWO_D_FIELDS, kindLabel, type WidgetView } from '@boardapp/shared/reports/widgets';
	import ChartCard from './ChartCard.svelte';
	import BarChart from './BarChart.svelte';
	import TimeChart from './TimeChart.svelte';
	import BurndownChart from './BurndownChart.svelte';
	import FilterChip from './FilterChip.svelte';
	import { FILTER_LABELS, SERIES_COLORS, statusColors } from './state';
	import { ArrowDown, ArrowUp, Settings2, Trash2, MoveHorizontal } from '@lucide/svelte';

	interface Props {
		widget: DashboardWidget;
		view: WidgetView;
		space: SpaceDetail;
		index: number;
		count: number;
		editing: boolean;
		spaceKey: string;
		options: Record<FilterKey, { value: string; label: string }[]>;
		savedFilters: SavedFilter[];
		onchange: (w: DashboardWidget) => void;
		onmove: (by: -1 | 1) => void;
		onremove: () => void;
	}
	let { widget, view, space, index, count, editing, spaceKey, options, savedFilters, onchange, onmove, onremove }: Props = $props();
	let open = $state(false);

	const colors = $derived(statusColors(space.statuses));
	const colorOf = (key: string, i: number) => colors.get(key) ?? SERIES_COLORS[i % SERIES_COLORS.length]!;
	const fmt = (r: { from: string; to: string }) => {
		const f = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
		return `${f(r.from)} to ${f(r.to)}`;
	};
	const set = (p: Partial<DashboardWidget>) => onchange({ ...widget, ...p });
	const setFilter = (k: FilterKey, c: FilterClause | undefined) => {
		const next = { ...(widget.filters ?? {}) };
		if (c?.values.length) next[k] = c;
		else delete next[k];
		set({ filters: next });
	};
	const usesRange = $derived(widget.kind === 'tile' || widget.kind === 'created-resolved' || widget.kind === 'flow');
	const startedSprints = $derived(space.sprints.filter((s) => s.state !== 'future'));
	const SIZES: { w: 1 | 2 | 3; label: string }[] = [
		{ w: 1, label: 'Narrow' },
		{ w: 2, label: 'Wide' },
		{ w: 3, label: 'Full width' }
	];
	const nFilters = $derived(Object.values(widget.filters ?? {}).filter((c) => c.values.length).length);
	const description = $derived(
		[view.range ? fmt(view.range) : '', nFilters ? `${nFilters} ${nFilters === 1 ? 'filter' : 'filters'}` : ''].filter(Boolean).join(' · ') || undefined
	);
</script>

<ChartCard id={`w-${widget.id}`} title={view.title} {description} columns={view.columns} rows={view.rows} empty={view.empty && view.chart.type !== 'error'}>
	{#snippet actions()}
		{#if editing}
			<button type="button" class="icon-btn size-8" aria-label={`Move ${view.title} up`} disabled={index === 0} onclick={() => onmove(-1)}><ArrowUp size={16} /></button>
			<button type="button" class="icon-btn size-8" aria-label={`Move ${view.title} down`} disabled={index === count - 1} onclick={() => onmove(1)}><ArrowDown size={16} /></button>
			<label class="flex items-center gap-1" title="Widget width">
				<MoveHorizontal size={16} aria-hidden="true" class="text-muted" />
				<select class="input h-8 w-auto py-0" aria-label={`Width of ${view.title}`} value={String(widget.w)} onchange={(e) => set({ w: Number(e.currentTarget.value) as 1 | 2 | 3 })}>
					{#each SIZES as s (s.w)}<option value={String(s.w)}>{s.label}</option>{/each}
				</select>
			</label>
			<button type="button" class="icon-btn size-8" aria-label={`Settings for ${view.title}`} aria-expanded={open} onclick={() => (open = !open)}><Settings2 size={16} /></button>
			<button type="button" class="icon-btn size-8" aria-label={`Remove ${view.title}`} onclick={onremove}><Trash2 size={16} /></button>
		{/if}
	{/snippet}

	{#if editing && open}
		<div class="no-print mb-3 flex flex-col gap-3 rounded-md border border-line bg-sunken p-3" data-testid="widget-settings" transition:fold>
			<p class="text-xs font-semibold text-muted">{kindLabel(widget.kind)}</p>
			<label class="block text-sm"><span class="field-label">Title</span>
				<input class="input" placeholder={view.title} value={widget.title ?? ''} oninput={(e) => set({ title: e.currentTarget.value || undefined })} />
			</label>
			{#if widget.kind === 'tile'}
				<label class="block text-sm"><span class="field-label">Number</span>
					<select class="input" value={widget.tile ?? 'scope'} onchange={(e) => set({ tile: e.currentTarget.value as DashboardWidget['tile'] })} aria-label="Tile number">
						{#each Object.entries(TILE_LABELS) as [v, l] (v)}<option value={v}>{l}</option>{/each}
					</select>
				</label>
			{/if}
			{#if usesRange}
				<label class="block text-sm"><span class="field-label">Dates</span>
					<select class="input" value={widget.range ?? '30d'} onchange={(e) => set({ range: e.currentTarget.value as DashboardWidget['range'] })} aria-label="Widget dates">
						<option value="this-sprint">This sprint</option><option value="last-sprint">Last sprint</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option>
					</select>
				</label>
			{/if}
			{#if widget.kind === 'burndown'}
				<label class="block text-sm"><span class="field-label">Sprint</span>
					<select class="input" value={widget.sprintId ?? ''} onchange={(e) => set({ sprintId: e.currentTarget.value || undefined })} aria-label="Burndown sprint">
						<option value="">The active sprint</option>
						{#each startedSprints as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
					</select>
				</label>
			{/if}
			{#if widget.kind === 'filter-results'}
				<label class="block text-sm"><span class="field-label">Saved filter</span>
					<select class="input" aria-label="Saved filter" value={savedFilters.find((f) => f.query === widget.query && f.name === widget.filterName)?.id ?? ''} onchange={(e) => {
						const f = savedFilters.find((x) => x.id === e.currentTarget.value);
						if (f) set({ query: f.query, filterName: f.name });
					}}>
						<option value="">Pick a saved filter…</option>
						{#each savedFilters as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
					</select>
				</label>
				<label class="block text-sm"><span class="field-label">Query</span>
					<input class="input font-mono text-sm" aria-label="Widget query" placeholder="status = 'In Progress'" value={widget.query ?? ''} onchange={(e) => set({ query: e.currentTarget.value, filterName: undefined })} />
				</label>
			{/if}
			{#if widget.kind === 'two-d'}
				<div class="grid grid-cols-2 gap-2">
					<label class="block text-sm"><span class="field-label">Rows</span>
						<select class="input" aria-label="Rows field" value={widget.x ?? 'assignee'} onchange={(e) => set({ x: e.currentTarget.value as DashboardWidget['x'] })}>
							{#each TWO_D_FIELDS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
						</select>
					</label>
					<label class="block text-sm"><span class="field-label">Columns</span>
						<select class="input" aria-label="Columns field" value={widget.y ?? 'status'} onchange={(e) => set({ y: e.currentTarget.value as DashboardWidget['y'] })}>
							{#each TWO_D_FIELDS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
						</select>
					</label>
				</div>
			{/if}
			<div>
				<span class="field-label">Filters for this widget</span>
				<div class="flex flex-wrap gap-2">
					{#each FILTER_KEYS as k (k)}
						{#if !(widget.kind === 'burndown' && k === 'sprint')}
							<FilterChip id={`${widget.id}-${k}`} label={FILTER_LABELS[k]} options={options[k]} clause={widget.filters?.[k]} onchange={(c) => setFilter(k, c)} />
						{/if}
					{/each}
				</div>
			</div>
		</div>
	{/if}

	{#if view.chart.type === 'tile'}
		<p class="text-3xl font-semibold tabular-nums" data-testid="widget-value">{view.chart.value}</p>
		{#if view.chart.detail}<p class="text-sm text-muted">{view.chart.detail}</p>{/if}
	{:else if view.chart.type === 'bars'}
		{@const bars = view.chart}
		<BarChart label={view.title} unit={bars.unit} digits={bars.digits} series={bars.series.map((s, i) => ({ ...s, color: colorOf(s.key, i) }))} rows={bars.rows} />
	{:else if view.chart.type === 'time'}
		{@const t = view.chart}
		<TimeChart mode={t.mode} label={view.title} days={t.days} series={t.series.map((s, i) => ({ ...s, color: t.mode === 'area' ? colorOf(s.key, i) : SERIES_COLORS[i]! }))} />
	{:else if view.chart.type === 'burndown'}
		<BurndownChart data={view.chart.data} label={view.title} />
	{:else if view.chart.type === 'list'}
		<ul class="divide-y divide-line text-sm" data-testid="widget-list">
			{#each view.chart.items as it (it.id)}
				<li class="flex items-center gap-2 py-1.5">
					<a class="shrink-0 font-mono text-xs whitespace-nowrap text-link hover:underline" href={`/s/${spaceKey}/item/${it.number}`}>{it.key}</a>
					<span class="min-w-0 flex-1 truncate" title={it.title}>{it.title}</span>
					<span class="shrink-0 text-xs text-muted">{it.status}</span>
				</li>
			{/each}
		</ul>
		{#if view.chart.more}<p class="mt-1 text-xs text-muted">and {view.chart.more} more (all of them are in the table and the CSV)</p>{/if}
	{:else if view.chart.type === 'matrix'}
		{@const t = view.chart.table}
		{@const max = Math.max(1, ...t.rows.flatMap((r) => t.cols.map((c) => t.counts[r.key]?.[c.key] ?? 0)))}
		<div class="max-h-96 overflow-auto">
			<table class="w-full border-collapse text-sm" data-testid="widget-matrix">
				<thead>
					<tr>
						<th scope="col" class="sticky top-0 bg-raised px-2 py-1 text-left text-xs font-semibold text-muted">{view.columns[0]}</th>
						{#each t.cols as c (c.key)}<th scope="col" class="sticky top-0 max-w-28 truncate bg-raised px-2 py-1 text-right text-xs font-semibold text-muted" title={c.label}>{c.label}</th>{/each}
						<th scope="col" class="sticky top-0 bg-raised px-2 py-1 text-right text-xs font-semibold">Total</th>
					</tr>
				</thead>
				<tbody>
					{#each t.rows as r (r.key)}
						<tr class="border-t border-line">
							<th scope="row" class="max-w-40 truncate px-2 py-1 text-left font-normal" title={r.label}>{r.label}</th>
							{#each t.cols as c (c.key)}
								{@const v = t.counts[r.key]?.[c.key] ?? 0}
								<td class="px-2 py-1 text-right tabular-nums" style={v ? `background: color-mix(in srgb, var(--ba-accent) ${Math.round((v / max) * 35)}%, transparent)` : ''}>{v || ''}</td>
							{/each}
							<td class="px-2 py-1 text-right font-semibold tabular-nums">{t.rowTotals[r.key] ?? 0}</td>
						</tr>
					{/each}
					<tr class="border-t-2 border-line">
						<th scope="row" class="px-2 py-1 text-left">Total</th>
						{#each t.cols as c (c.key)}<td class="px-2 py-1 text-right font-semibold tabular-nums">{t.colTotals[c.key] ?? 0}</td>{/each}
						<td class="px-2 py-1 text-right font-semibold tabular-nums">{t.total}</td>
					</tr>
				</tbody>
			</table>
		</div>
	{:else if view.chart.type === 'error'}
		<p class="py-6 text-center text-sm text-muted">{view.chart.message}</p>
	{/if}
</ChartCard>
