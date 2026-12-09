<!-- Values per day: lines (created vs resolved) or stacked areas (cumulative flow). A crosshair and tooltip follow the pointer or the arrow keys. -->
<script lang="ts">
	import { axisFont, labelStep } from './axis';
	interface Props {
		days: string[];
		series: { key: string; name: string; color: string; values: number[] }[];
		mode: 'line' | 'area';
		label: string;
	}
	let { days, series, mode, label }: Props = $props();

	const W = 640;
	const H = 220;
	// Text renders at about 12.5px whatever the card width (the SVG scales with the card).
	let cw = $state(0);
	const fs = $derived(axisFont(cw, W));
	const L = $derived(Math.round(fs * 3.2));
	const B = $derived(Math.round(fs * 2));
	const T = 8;
	const R = 8;
	const pw = $derived(W - L - R);
	const ph = $derived(H - T - B);
	// Areas stack bottom to top in series order; lines share one zero-based axis.
	const stacks = $derived.by(() => {
		const acc = days.map(() => 0);
		return series.map((s) => {
			const lo = [...acc];
			s.values.forEach((v, i) => (acc[i]! += mode === 'area' ? v : 0));
			return { lo, hi: mode === 'area' ? [...acc] : s.values };
		});
	});
	const max = $derived(Math.max(1, ...stacks.flatMap((s) => s.hi)));
	const nice = $derived(max <= 5 ? 5 : Math.ceil(max / 5) * 5);
	const x = (i: number) => L + (days.length <= 1 ? pw / 2 : (i / (days.length - 1)) * pw);
	const y = (v: number) => T + ph - (v / nice) * ph;
	const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
	const area = (lo: number[], hi: number[]) => `${path(hi)}${lo.map((v, i) => `L${x(lo.length - 1 - i).toFixed(1)},${y(lo[lo.length - 1 - i]!).toFixed(1)}`).join('')}Z`;
	const ticks = $derived([0, nice / 2, nice]);
	const labelEvery = $derived(labelStep(days.length, pw, fs));
	const short = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

	let hover = $state<number | null>(null);
	let svg: SVGSVGElement | undefined = $state();
	function move(e: PointerEvent) {
		if (!svg || !days.length) return;
		const box = svg.getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		hover = Math.min(days.length - 1, Math.max(0, Math.round(((px - L) / pw) * (days.length - 1))));
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'ArrowRight') hover = Math.min(days.length - 1, (hover ?? -1) + 1);
		else if (e.key === 'ArrowLeft') hover = Math.max(0, (hover ?? days.length) - 1);
		else return;
		e.preventDefault();
	}
	const tipLeft = $derived(hover == null ? 0 : (x(hover) / W) * 100);
</script>

<div class="relative" bind:clientWidth={cw}>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<svg
		bind:this={svg}
		viewBox="0 0 {W} {H}"
		class="block h-auto w-full touch-none outline-none focus-visible:outline-2 focus-visible:outline-focus"
		role="img"
		aria-label="{label}. Use the left and right arrow keys to read each day."
		tabindex="0"
		onpointermove={move}
		onpointerleave={() => (hover = null)}
		onkeydown={key}
		onblur={() => (hover = null)}
	>
		{#each ticks as t (t)}
			<line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--ba-border)" stroke-width="1" />
			<text x={L - 6} y={y(t)} text-anchor="end" dominant-baseline="middle" font-size={fs} fill="var(--ba-text-muted)" class="tabular-nums">{t}</text>
		{/each}
		{#each days as d, i (d)}
			{#if i % labelEvery === 0}
				<text x={x(i)} y={H - fs * 0.6} text-anchor="middle" font-size={fs} fill="var(--ba-text-muted)" class="axis-x">{short(d)}</text>
			{/if}
		{/each}
		{#each series as s, si (s.key)}
			{#if mode === 'area'}
				<path d={area(stacks[si]!.lo, stacks[si]!.hi)} fill={s.color} fill-opacity="0.85" stroke="var(--ba-bg)" stroke-width="1" />
			{:else}
				<path d={path(s.values)} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
			{/if}
		{/each}
		{#if hover != null}
			<line x1={x(hover)} x2={x(hover)} y1={T} y2={T + ph} stroke="var(--ba-text-muted)" stroke-width="1" stroke-dasharray="3 3" />
			{#if mode === 'line'}
				{#each series as s (s.key)}
					<circle cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="4" fill={s.color} stroke="var(--ba-bg)" stroke-width="2" />
				{/each}
			{/if}
		{/if}
	</svg>
	{#if hover != null}
		<div class="chart-tip" style="left:{tipLeft}%;top:0" role="tooltip" data-testid="chart-tip">
			<div class="font-semibold">{short(days[hover]!)}</div>
			{#each [...series].reverse() as s (s.key)}
				<div class="flex items-center gap-1.5"><span class="inline-block size-2 rounded-xs" style="background:{s.color}"></span>{s.name}: <span class="tabular-nums">{s.values[hover] ?? 0}</span></div>
			{/each}
		</div>
	{/if}
</div>
