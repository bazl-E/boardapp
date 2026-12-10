<!-- Donut chart: one segment per slice with items, the total in the middle. Hover or focus a segment for its value. -->
<script lang="ts">
	import { arcPath, donutArcs, percent, type Slice } from './summary';

	let { slices, colors, label, unit = 'items' }: { slices: Slice[]; colors: Record<string, string>; label: string; unit?: string } = $props();
	const arcs = $derived(donutArcs(slices));
	const total = $derived(slices.reduce((a, s) => a + s.count, 0));
	const words = $derived(slices.map((s) => `${s.count} ${s.name.toLowerCase()}`).join(', '));
</script>

<div class="flex flex-wrap items-center gap-6">
	<svg viewBox="0 0 200 200" class="size-44 shrink-0" role="img" aria-label={`${label}: ${total} ${unit}; ${words}`}>
		{#if !arcs.length}
			<circle cx="100" cy="100" r="74" fill="none" stroke="var(--ba-border)" stroke-width="32" />
		{/if}
		{#each arcs as a (a.key)}
			<path d={arcPath(100, 100, 90, 58, a.a0, a.a1)} fill={colors[a.key] ?? 'var(--ba-text-muted)'} data-slice={a.key}>
				<title>{a.name}: {a.count} ({percent(a.count, total)})</title>
			</path>
		{/each}
		<text x="100" y="98" text-anchor="middle" font-size="30" font-weight="600" class="fill-fg">{total}</text>
		<text x="100" y="122" text-anchor="middle" font-size="13" class="fill-muted">{unit}</text>
	</svg>
	<ul class="flex min-w-40 flex-col gap-1.5 text-sm">
		{#each slices as s (s.key)}
			<li class="flex items-center gap-2">
				<span class="size-3 shrink-0 rounded-sm" style:background={colors[s.key] ?? 'var(--ba-text-muted)'} aria-hidden="true"></span>
				<span class="flex-1">{s.name}</span>
				<span class="tabular-nums">{s.count}</span>
			</li>
		{/each}
	</ul>
</div>
