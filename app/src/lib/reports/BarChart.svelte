<!-- Horizontal stacked bars: one row per category, one segment per series. Hover or focus a segment for its value. -->
<script lang="ts">
	export interface BarRow {
		label: string;
		values: Record<string, number>;
	}
	interface Props {
		rows: BarRow[];
		series: { key: string; name: string; color: string }[];
		unit?: string;
		/** Decimal places in labels and tooltips. */
		digits?: number;
		label: string;
	}
	let { rows, series, unit = '', digits = 0, label }: Props = $props();

	const ROW = 28;
	const GAP = 10;
	const LABEL_W = 132;
	const W = 640;
	const plotW = W - LABEL_W - 56;
	const totals = $derived(rows.map((r) => series.reduce((a, s) => a + (r.values[s.key] ?? 0), 0)));
	const max = $derived(Math.max(1, ...totals));
	const H = $derived(rows.length * (ROW + GAP) + 4);
	const fmt = (v: number) => (digits ? v.toFixed(digits) : String(Math.round(v)));
	let tip = $state<{ x: number; y: number; text: string } | null>(null);
	const show = (e: MouseEvent | FocusEvent, text: string) => {
		const el = e.currentTarget as SVGElement;
		const box = el.closest('svg')!.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		tip = { x: r.left - box.left + r.width / 2, y: r.top - box.top, text };
	};
</script>

<div class="relative">
	<svg viewBox="0 0 {W} {H}" class="block h-auto w-full" role="img" aria-label={label}>
		{#each rows as r, i (r.label + i)}
			{@const y = i * (ROW + GAP) + 2}
			{@const segs = series.filter((s) => (r.values[s.key] ?? 0) > 0)}
			<text x={LABEL_W - 8} y={y + ROW / 2} dominant-baseline="middle" text-anchor="end" class="fill-current text-[12px] text-muted">{r.label.length > 18 ? r.label.slice(0, 17) + '…' : r.label}</text>
			{#each segs as s, j (s.key)}
				{@const before = segs.slice(0, j).reduce((a, x) => a + (r.values[x.key] ?? 0), 0)}
				{@const v = r.values[s.key] ?? 0}
				{@const x0 = LABEL_W + (before / max) * plotW}
				{@const w = Math.max(1, (v / max) * plotW - (j < segs.length - 1 ? 2 : 0))}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<rect
					x={x0}
					{y}
					width={w}
					height={ROW}
					rx={j === segs.length - 1 ? 4 : 0}
					fill={s.color}
					tabindex="0"
					role="graphics-symbol"
					aria-label="{r.label}, {s.name}: {fmt(v)}{unit}"
					onmouseenter={(e) => show(e, `${r.label} · ${s.name}: ${fmt(v)}${unit}`)}
					onfocus={(e) => show(e, `${r.label} · ${s.name}: ${fmt(v)}${unit}`)}
					onmouseleave={() => (tip = null)}
					onblur={() => (tip = null)}
					class="outline-none focus-visible:stroke-[var(--ba-focus)] focus-visible:stroke-2"
				/>
			{/each}
			<text x={LABEL_W + (totals[i]! / max) * plotW + 6} y={y + ROW / 2} dominant-baseline="middle" class="fill-current text-[12px] tabular-nums">{fmt(totals[i]!)}{unit}</text>
		{/each}
	</svg>
	{#if tip}
		<div class="chart-tip" style="left:{tip.x}px;top:{tip.y}px" role="tooltip">{tip.text}</div>
	{/if}
</div>
