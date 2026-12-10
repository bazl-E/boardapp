<!-- Row 17: a small map of the columns under a board that scrolls sideways, with a draggable box for the visible part. -->
<script lang="ts">
	let { scroller, columns }: { scroller: HTMLElement | undefined; columns: { name: string; count: number }[] } = $props();
	let total = $state(1);
	let view = $state(1);
	let left = $state(0);
	const W = 160;

	function measure() {
		if (!scroller) return;
		total = Math.max(1, scroller.scrollWidth);
		view = scroller.clientWidth;
		left = scroller.scrollLeft;
	}
	$effect(() => {
		const el = scroller;
		if (!el) return;
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		for (const c of el.children) ro.observe(c);
		el.addEventListener('scroll', measure, { passive: true });
		return () => {
			ro.disconnect();
			el.removeEventListener('scroll', measure);
		};
	});
	$effect(() => {
		void columns.length;
		queueMicrotask(measure);
	});
	const overflow = $derived(total > view + 2);
	const boxW = $derived(Math.max(12, (view / total) * W));
	const boxX = $derived((left / total) * W);
	const scrollTo = (x: number, smooth = false) => scroller?.scrollTo({ left: Math.max(0, (x / W) * total), behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });

	let dragFrom: { x: number; left: number } | null = null;
	function down(e: PointerEvent) {
		const t = e.currentTarget as HTMLElement;
		const r = t.getBoundingClientRect();
		const x = e.clientX - r.left;
		// A press outside the box centres the box there first.
		if (x < boxX || x > boxX + boxW) scrollTo(x - boxW / 2);
		dragFrom = { x: e.clientX, left: scroller?.scrollLeft ?? 0 };
		t.setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!dragFrom || !scroller) return;
		scroller.scrollLeft = dragFrom.left + ((e.clientX - dragFrom.x) / W) * total;
	}
	const up = () => (dragFrom = null);
	function key(e: KeyboardEvent) {
		if (!scroller) return;
		const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (e.key === 'Home') scroller.scrollLeft = 0;
		else if (e.key === 'End') scroller.scrollLeft = total;
		else if (step) scroller.scrollLeft += step * view * 0.5;
		else return;
		e.preventDefault();
	}
</script>

{#if overflow}
	<div
		class="minimap relative h-6 shrink-0 cursor-pointer touch-none rounded-sm border border-line bg-sunken"
		style:width={`${W}px`}
		role="scrollbar"
		aria-label="Board minimap"
		aria-controls="board-columns"
		aria-orientation="horizontal"
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={Math.round((left / Math.max(1, total - view)) * 100)}
		tabindex="0"
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
		onkeydown={key}
		data-testid="board-minimap"
	>
		<div class="pointer-events-none absolute inset-0.5 flex gap-px">
			{#each columns as c (c.name)}<span class="flex-1 rounded-[1px] bg-btn-secondary" title={c.name}></span>{/each}
		</div>
		<div class="pointer-events-none absolute top-0 bottom-0 rounded-sm border-2 border-accent bg-accent-subtle/40" style:left={`${boxX}px`} style:width={`${boxW}px`} data-testid="minimap-box"></div>
	</div>
{/if}
