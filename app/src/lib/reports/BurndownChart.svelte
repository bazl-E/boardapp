<!-- Sprint burndown: remaining work per working day (solid), the ideal line (dashed) and markers where scope was added. -->
<script lang="ts">
	import type { Burndown } from '@boardapp/shared/reports/burndown';
	import { axisFont, labelStep } from './axis';

	interface Props {
		data: Burndown;
		label: string;
	}
	let { data, label }: Props = $props();

	const W = 640;
	const H = 240;
	let cw = $state(0);
	const fs = $derived(axisFont(cw, W));
	const L = $derived(Math.round(fs * 3.2));
	const B = $derived(Math.round(fs * 2));
	const T = 12;
	const R = 12;
	const pw = $derived(W - L - R);
	const ph = $derived(H - T - B);
	const pts = $derived(data.points);
	const max = $derived(Math.max(1, data.scope, ...pts.map((p) => p.remaining ?? 0), ...pts.map((p) => p.ideal)));
	const nice = $derived(max <= 5 ? 5 : Math.ceil(max / 5) * 5);
	const x = (i: number) => L + (pts.length <= 1 ? pw / 2 : (i / (pts.length - 1)) * pw);
	const y = (v: number) => T + ph - (v / nice) * ph;
	const idealPath = $derived(pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.ideal).toFixed(1)}`).join(''));
	const actualPath = $derived.by(() => {
		let d = '';
		pts.forEach((p, i) => {
			if (p.remaining == null) return;
			d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.remaining).toFixed(1)}`;
		});
		return d;
	});
	const ticks = $derived([0, nice / 2, nice]);
	const labelEvery = $derived(labelStep(pts.length, pw, fs));
	const short = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
	const unit = $derived(data.unit === 'points' ? 'pts' : 'items');

	let hover = $state<number | null>(null);
	let svg: SVGSVGElement | undefined = $state();
	function move(e: PointerEvent) {
		if (!svg || !pts.length) return;
		const box = svg.getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		hover = Math.min(pts.length - 1, Math.max(0, Math.round(((px - L) / pw) * (pts.length - 1))));
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'ArrowRight') hover = Math.min(pts.length - 1, (hover ?? -1) + 1);
		else if (e.key === 'ArrowLeft') hover = Math.max(0, (hover ?? pts.length) - 1);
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
		aria-label="{label}. Use the left and right arrow keys to read each working day."
		tabindex="0"
		onpointermove={move}
		onpointerleave={() => (hover = null)}
		onkeydown={key}
		onblur={() => (hover = null)}
		data-testid="burndown-chart"
	>
		{#each ticks as t (t)}
			<line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--ba-border)" stroke-width="1" />
			<text x={L - 8} y={y(t)} text-anchor="end" dominant-baseline="middle" font-size={fs} fill="var(--ba-text-muted)" class="tabular-nums">{t}</text>
		{/each}
		{#each pts as p, i (p.day)}
			{#if i % labelEvery === 0}
				<text x={x(i)} y={H - fs * 0.6} text-anchor="middle" font-size={fs} fill="var(--ba-text-muted)" class="axis-x">{short(p.day)}</text>
			{/if}
		{/each}
		{#each data.changes as c (c.day)}
			{@const i = pts.findIndex((p) => p.day === c.day)}
			<g data-testid="scope-change">
				<line x1={x(i)} x2={x(i)} y1={T} y2={T + ph} stroke="var(--ba-warning)" stroke-width="1.5" stroke-dasharray="2 3" />
				<path d="M{x(i) - 6},{T - 2} L{x(i) + 6},{T - 2} L{x(i)},{T + 7}Z" fill="var(--ba-warning)"><title>Scope added on {short(c.day)}: +{c.added} {unit}</title></path>
			</g>
		{/each}
		<path d={idealPath} fill="none" stroke="var(--ba-text-muted)" stroke-width="1.5" stroke-dasharray="6 4" />
		<path d={actualPath} fill="none" stroke="var(--ba-danger)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
		{#each pts as p, i (p.day)}
			{#if p.remaining != null}<circle cx={x(i)} cy={y(p.remaining)} r="3" fill="var(--ba-danger)" />{/if}
		{/each}
		{#if hover != null}
			<line x1={x(hover)} x2={x(hover)} y1={T} y2={T + ph} stroke="var(--ba-text-muted)" stroke-width="1" stroke-dasharray="3 3" />
		{/if}
	</svg>
	{#if hover != null}
		{@const p = pts[hover]!}
		<div class="chart-tip" style="left:{tipLeft}%;top:0" role="tooltip" data-testid="chart-tip">
			<div class="font-semibold">{short(p.day)}</div>
			<div>Remaining: <span class="tabular-nums">{p.remaining ?? 'not yet'}</span> {p.remaining == null ? '' : unit}</div>
			<div>Ideal: <span class="tabular-nums">{p.ideal}</span> {unit}</div>
			{#if p.added}<div>Added: <span class="tabular-nums">+{p.added}</span> {unit}</div>{/if}
			{#if p.done}<div>Done: <span class="tabular-nums">{p.done}</span> {unit}</div>{/if}
		</div>
	{/if}
</div>
