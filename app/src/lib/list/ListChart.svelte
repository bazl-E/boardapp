<!--
	Chart of the current list (gap row 116): rows counted by one column, as bars (reports' BarChart), a pie or a table.
	Counts the rows that match the filters and view settings, not only the rendered page.
-->
<script lang="ts">
	import type { CustomField, Item, SpaceDetail } from '@boardapp/shared';
	import BarChart from '#lib/reports/BarChart.svelte';
	import { SERIES_COLORS } from '#lib/reports/state.js';
	import { columnLabel, type ColumnId } from './columns';
	import { CHART_COLUMNS, chartCounts } from './view';

	let { rows, space, titles, fields = [], onclose }: { rows: Item[]; space: SpaceDetail; titles: Map<string, string>; fields?: CustomField[]; onclose: () => void } = $props();
	let by = $state<ColumnId>('status');
	let kind = $state<'bar' | 'pie' | 'table'>('bar');
	const counts = $derived(chartCounts(rows, by, space, titles, fields));
	const total = $derived(counts.reduce((n, c) => n + c.count, 0));
	const color = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;

	/** Pie slices as SVG arc paths on a 100 x 100 box. */
	const slices = $derived.by(() => {
		let a = -Math.PI / 2;
		return counts.map((c, i) => {
			const frac = total ? c.count / total : 0;
			const a2 = a + frac * Math.PI * 2;
			const p = (t: number) => `${50 + 45 * Math.cos(t)} ${50 + 45 * Math.sin(t)}`;
			const d = frac >= 0.9999 ? 'M 5 50 A 45 45 0 1 1 95 50 A 45 45 0 1 1 5 50 Z' : `M 50 50 L ${p(a)} A 45 45 0 ${frac > 0.5 ? 1 : 0} 1 ${p(a2)} Z`;
			a = a2;
			return { ...c, d, color: color(i), pct: Math.round(frac * 100) };
		});
	});
	const title = $derived(`Work items by ${columnLabel(by, fields).toLowerCase()}`);
</script>

<section class="mb-3 rounded-md border border-line bg-raised p-3" aria-label="List chart">
	<div class="mb-2 flex flex-wrap items-center gap-2">
		<h2 class="text-sm font-semibold">{title}</h2>
		<span class="text-xs text-muted">({rows.length} {rows.length === 1 ? 'item' : 'items'})</span>
		<label class="ml-auto flex items-center gap-1 text-sm">
			Count by
			<select class="input h-8 w-auto" aria-label="Chart field" bind:value={by}>
				{#each CHART_COLUMNS as c (c)}<option value={c}>{columnLabel(c, fields)}</option>{/each}
			</select>
		</label>
		<div class="flex rounded-sm border border-line" role="radiogroup" aria-label="Chart type">
			{#each [['bar', 'Bar'], ['pie', 'Pie'], ['table', 'Table']] as [k, l] (k)}
				<button type="button" role="radio" aria-checked={kind === k} class="px-2 py-1 text-sm {kind === k ? 'bg-selected text-link' : 'hover:bg-hover'}" onclick={() => (kind = k as typeof kind)}>{l}</button>
			{/each}
		</div>
		<button type="button" class="btn btn-subtle btn-sm" onclick={onclose}>Close chart</button>
	</div>
	{#if !counts.length}
		<p class="text-sm text-muted">No items to count.</p>
	{:else if kind === 'bar'}
		<BarChart label={title} series={[{ key: 'n', name: 'Items', color: 'var(--ba-accent)' }]} rows={counts.map((c) => ({ label: c.label, values: { n: c.count } }))} />
	{:else if kind === 'pie'}
		<div class="flex flex-wrap items-center gap-4">
			<svg viewBox="0 0 100 100" class="size-40 shrink-0" role="img" aria-label={`${title}: ${counts.map((c) => `${c.label} ${c.count}`).join(', ')}`}>
				{#each slices as s (s.label)}<path d={s.d} fill={s.color} stroke="var(--ba-surface-raised)" stroke-width="0.6"><title>{s.label}: {s.count}</title></path>{/each}
			</svg>
			<ul class="flex flex-col gap-1 text-sm" aria-label="Legend">
				{#each slices as s (s.label)}
					<li class="flex items-center gap-2"><span class="size-3 rounded-xs" style:background={s.color}></span>{s.label}<span class="text-muted tabular-nums">{s.count} ({s.pct}%)</span></li>
				{/each}
			</ul>
		</div>
	{:else}
		<table class="w-full max-w-md text-sm" aria-label={title}>
			<thead><tr class="text-left text-xs text-muted"><th class="py-1 font-semibold">{columnLabel(by, fields)}</th><th class="py-1 text-right font-semibold">Items</th><th class="py-1 text-right font-semibold">Share</th></tr></thead>
			<tbody>
				{#each counts as c (c.label)}
					<tr class="border-t border-line"><td class="py-1">{c.label}</td><td class="py-1 text-right tabular-nums">{c.count}</td><td class="py-1 text-right text-muted tabular-nums">{total ? Math.round((c.count / total) * 100) : 0}%</td></tr>
				{/each}
			</tbody>
		</table>
	{/if}
</section>
