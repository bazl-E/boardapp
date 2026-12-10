<!-- Workflow diagram: statuses as nodes, allowed moves as arrows (workflowDiagram.ts lays them out). Zoom with the
     buttons or Ctrl/Cmd + wheel, pan by dragging the background, fit to screen, and move a node by dragging it or
     with the arrow keys while it has focus (Shift for bigger steps). Moved nodes are reported through `onmove`;
     the page saves them with the workflow. Editing moves stays in the grid. -->
<script lang="ts">
	import type { StatusCategory } from '@boardapp/shared';
	import type { WorkflowRules } from '@boardapp/shared/workflow';
	import { Maximize, Minus, Plus } from '@lucide/svelte';
	import { ANY, buildDiagram, clampScale, edgePath, fitView, movesText, nudge, NODE_H, NODE_W, zoomAt, type Positions, type View } from './workflowDiagram';

	let {
		statuses,
		rules,
		positions = {},
		onmove
	}: {
		statuses: { id: string; name: string; category: StatusCategory }[];
		rules: WorkflowRules;
		positions?: Positions;
		onmove?: (id: string, p: { x: number; y: number }) => void;
	} = $props();

	const d = $derived(buildDiagram(statuses, rules, positions));
	const nameOf = (id: string) => d.nodes.find((n) => n.id === id)?.name ?? id;
	const byId = $derived(new Map(d.nodes.map((n) => [n.id, n])));

	let box: HTMLDivElement | undefined = $state();
	let w = $state(0);
	let h = $state(0);
	let view = $state<View>({ scale: 1, tx: 0, ty: 0 });
	let fitted = false;
	$effect(() => {
		if (!fitted && w && h && d.nodes.length) {
			fitted = true;
			view = fitView(d.nodes, w, h);
		}
	});
	const fit = () => (view = fitView(d.nodes, w, h));
	const zoom = (f: number) => (view = zoomAt(view, f, w / 2, h / 2));

	/* pan (background) and drag (node) with the pointer */
	let drag: { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number } | null = null;
	function down(e: PointerEvent, id?: string) {
		if (e.button !== 0) return;
		const n = id ? byId.get(id) : null;
		drag = n ? { kind: 'node', id, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y } : { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.tx, oy: view.ty };
		(e.currentTarget as Element).setPointerCapture?.(e.pointerId);
		e.stopPropagation();
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const dx = e.clientX - drag.sx;
		const dy = e.clientY - drag.sy;
		if (drag.kind === 'pan') view = { ...view, tx: Math.round(drag.ox + dx), ty: Math.round(drag.oy + dy) };
		else if (drag.id) onmove?.(drag.id, { x: Math.max(0, Math.round(drag.ox + dx / view.scale)), y: Math.max(0, Math.round(drag.oy + dy / view.scale)) });
	}
	const up = () => (drag = null);
	function wheel(e: WheelEvent) {
		if (!(e.ctrlKey || e.metaKey) || !box) return;
		e.preventDefault();
		const r = box.getBoundingClientRect();
		view = zoomAt(view, e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
	}
	$effect(() => {
		if (!box) return;
		box.addEventListener('wheel', wheel, { passive: false });
		return () => box?.removeEventListener('wheel', wheel);
	});
	function key(e: KeyboardEvent, id: string) {
		const n = byId.get(id);
		const p = n && nudge(n, e.key, e.shiftKey);
		if (!p) return;
		e.preventDefault();
		onmove?.(id, p);
	}
	const fillOf = (c: StatusCategory | 'any') => (c === 'todo' ? 'fill-status-todo-bg' : c === 'inprogress' ? 'fill-status-progress-bg' : c === 'done' ? 'fill-status-done-bg' : 'fill-raised');
	const textOf = (c: StatusCategory | 'any') => (c === 'todo' ? 'fill-status-todo-text' : c === 'inprogress' ? 'fill-status-progress-text' : c === 'done' ? 'fill-status-done-text' : 'fill-muted');
	const moveCount = $derived(d.edges.length);
</script>

<div class="rounded-md border border-line" data-testid="workflow-diagram">
	<div class="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1">
		<span class="mr-auto text-xs text-muted">Drag the background to pan, Ctrl or Cmd + wheel to zoom. Focus a status and use the arrow keys to move it.</span>
		<button class="icon-btn size-8" aria-label="Zoom out" disabled={view.scale <= clampScale(0)} onclick={() => zoom(1 / 1.25)}><Minus size={16} /></button>
		<output class="w-12 text-center text-xs tabular-nums" aria-label="Zoom level">{Math.round(view.scale * 100)}%</output>
		<button class="icon-btn size-8" aria-label="Zoom in" disabled={view.scale >= clampScale(99)} onclick={() => zoom(1.25)}><Plus size={16} /></button>
		<button class="btn btn-subtle btn-sm" onclick={fit}><Maximize size={14} /> Fit to screen</button>
	</div>
	<div bind:this={box} bind:clientWidth={w} bind:clientHeight={h} class="relative h-80 touch-none overflow-hidden bg-sunken select-none max-sm:h-64" onpointerdown={(e) => down(e)} onpointermove={move} onpointerup={up} onpointercancel={up} role="presentation">
		<svg width="100%" height="100%" role="group" aria-label={`Workflow diagram: ${statuses.length} statuses and ${moveCount} allowed moves`} data-scale={view.scale}>
			<defs>
				<marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
					<path d="M0,0 L10,5 L0,10 z" class="fill-muted" />
				</marker>
				<marker id="wf-arrow-any" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
					<path d="M0,0 L10,5 L0,10 z" class="fill-link" />
				</marker>
			</defs>
			<g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
				{#each d.edges as e (`${e.from}>${e.to}`)}
					{@const a = byId.get(e.from)}
					{@const b = byId.get(e.to)}
					{#if a && b}
						<path
							d={edgePath(a, b, e.bend)}
							fill="none"
							class={e.kind === 'any' ? 'stroke-link' : 'stroke-muted'}
							stroke-width="1.5"
							stroke-dasharray={e.kind === 'any' ? '5 4' : undefined}
							marker-end={`url(#${e.kind === 'any' ? 'wf-arrow-any' : 'wf-arrow'})`}
							data-edge={`${nameOf(e.from)} > ${nameOf(e.to)}`}
						/>
					{/if}
				{/each}
				{#each d.nodes as n (n.id)}
					<g
						transform={`translate(${n.x} ${n.y})`}
						class="cursor-grab outline-none focus-visible:[&>rect]:stroke-focus"
						tabindex="0"
						role="button"
						aria-roledescription="status"
						aria-label={`${n.name}. ${movesText(d.edges, n.id, nameOf)}.`}
						data-node={n.id === ANY ? 'any' : n.name}
						onpointerdown={(e) => down(e, n.id)}
						onkeydown={(e) => key(e, n.id)}
					>
						<rect width={NODE_W} height={NODE_H} rx="6" class="{fillOf(n.category)} stroke-line-strong" stroke-width="1.5" stroke-dasharray={n.id === ANY ? '4 3' : undefined} />
						<text x={NODE_W / 2} y={NODE_H / 2 + 4.5} text-anchor="middle" font-size="13" font-weight="600" class={textOf(n.category)}>{n.name.length > 20 ? `${n.name.slice(0, 19)}…` : n.name}</text>
					</g>
				{/each}
			</g>
		</svg>
	</div>
</div>
