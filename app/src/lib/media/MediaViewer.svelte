<!--
	The app's one media viewer (lightbox). Reads the shared `viewer` state (viewer.svelte.ts); open it with
	`openMedia(list, index, opener)`. Mount it once with <MediaViewer /> (AttachmentList does this; extra
	instances stay idle). Images zoom (buttons, + - 0 1, Ctrl/Cmd + wheel, pinch, double-click) and pan;
	videos use VideoPlayer; other files show a card with Download. Esc closes and focus returns to the opener.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { ChevronLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileText, Maximize2, Minimize2, Play, X, ZoomIn, ZoomOut } from '@lucide/svelte';
	import { formatBytes } from '#lib/attachments/upload.js';
	import VideoPlayer from './VideoPlayer.svelte';
	import { claimHost, closeMedia, viewer } from './viewer.svelte';
	import { clampPan, downloadUrl, fitScale, keyAction, MAX_ZOOM, MIN_ZOOM, stepZoom, wheelFactor, wrap, zoomAt, zoomLabel, type View } from './media';

	const host = claimHost();
	onDestroy(host.release);

	const list = $derived(viewer.list);
	const index = $derived(wrap(viewer.index, list.length));
	const cur = $derived(viewer.open && host.primary ? list[index] : undefined);

	let dialog = $state<HTMLDivElement>();
	let stage = $state<HTMLDivElement>();
	let player = $state<VideoPlayer>();
	let stageW = $state(0);
	let stageH = $state(0);
	let nat = $state({ w: 0, h: 0 });
	let v = $state<View>({ scale: 1, x: 0, y: 0 });
	let fitMode = $state(true);
	let chrome = $state(true);
	let animate = $state(true);
	let dragging = $state(false);

	const fit = $derived(fitScale(nat.w, nat.h, stageW, stageH));
	const zoomed = $derived(v.scale > fit + 0.001);

	function setView(next: View, anim = true) {
		animate = anim;
		v = clampPan(next, nat.w, nat.h, stageW, stageH);
	}
	function toFit(anim = true) {
		fitMode = true;
		animate = anim;
		v = { scale: fit, x: 0, y: 0 };
	}
	function toActual() {
		fitMode = false;
		setView(zoomAt(v, 1));
	}
	function zoomTo(scale: number, px = 0, py = 0, anim = true) {
		fitMode = false;
		setView(zoomAt(v, scale, px, py), anim);
	}

	// Refit when the stage or image size changes while in fit mode.
	$effect(() => {
		void fit;
		if (fitMode) toFit(false);
	});

	// New media: reset zoom and size.
	let lastId = '';
	$effect(() => {
		const id = cur?.id ?? '';
		if (id === lastId) return;
		lastId = id;
		nat = { w: 0, h: 0 };
		fitMode = true;
		chrome = true;
	});

	// Opening: focus the dialog. Closing returns focus (closeMedia).
	let wasOpen = false;
	$effect(() => {
		const open = !!cur;
		if (open && !wasOpen) void tick().then(() => dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus());
		wasOpen = open;
	});

	function go(d: number) {
		if (list.length < 2) return;
		viewer.index = wrap(index + d, list.length);
	}

	function onKey(e: KeyboardEvent) {
		if (!cur) return;
		if (e.key === 'Tab') return trapFocus(e);
		const t = e.target as HTMLElement | null;
		// Space and Enter on a focused button press that button.
		if ((e.key === ' ' || e.key === 'Enter') && t?.closest('button, a, select')) return;
		if (t?.matches('select, input:not([type="range"])')) return;
		const a = keyAction(e, cur.kind);
		if (!a) return;
		e.preventDefault();
		e.stopPropagation();
		if (a.type === 'close') closeMedia();
		else if (a.type === 'prev') go(-1);
		else if (a.type === 'next') go(1);
		else if (a.type === 'zoomIn') zoomTo(stepZoom(v.scale, 1));
		else if (a.type === 'zoomOut') zoomTo(stepZoom(v.scale, -1));
		else if (a.type === 'fit') toFit();
		else if (a.type === 'actual') toActual();
		else player?.act(a);
	}

	function trapFocus(e: KeyboardEvent) {
		if (!dialog) return;
		const els = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, select, iframe, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null || el === document.activeElement);
		if (!els.length) return;
		const first = els[0]!;
		const last = els[els.length - 1]!;
		if (!dialog.contains(document.activeElement)) {
			e.preventDefault();
			first.focus();
		} else if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first.focus();
		}
	}

	/* Pointer: drag to pan, pinch to zoom, swipe to navigate, tap toggles the controls. */
	const pointers = new Map<number, { x: number; y: number }>();
	let start: { x: number; y: number; vx: number; vy: number; t: number } | null = null;
	let pinch: { d: number; scale: number } | null = null;
	let moved = false;

	function rel(x: number, y: number) {
		const r = stage!.getBoundingClientRect();
		return { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) };
	}
	function onDown(e: PointerEvent) {
		if (cur?.kind !== 'image' || e.button > 0) return;
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		moved = false;
		if (pointers.size === 1) start = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, t: Date.now() };
		if (pointers.size === 2) {
			const [a, b] = [...pointers.values()];
			pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), scale: v.scale };
		}
	}
	function onMove(e: PointerEvent) {
		if (!pointers.has(e.pointerId)) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size === 2 && pinch) {
			const [a, b] = [...pointers.values()];
			const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
			const c = rel((a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
			moved = true;
			zoomTo(pinch.scale * (d / pinch.d), c.x, c.y, false);
			return;
		}
		if (!start) return;
		const dx = e.clientX - start.x;
		const dy = e.clientY - start.y;
		if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
		if (zoomed && moved) {
			dragging = true;
			fitMode = false;
			setView({ scale: v.scale, x: start.vx + dx, y: start.vy + dy }, false);
		}
	}
	function onUp(e: PointerEvent) {
		if (!pointers.has(e.pointerId)) return;
		pointers.delete(e.pointerId);
		if (pointers.size < 2) pinch = null;
		if (pointers.size) return;
		const s = start;
		start = null;
		dragging = false;
		if (!s || zoomed) return;
		const dx = e.clientX - s.x;
		const dy = e.clientY - s.y;
		if (e.pointerType !== 'mouse' && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - s.t < 800) go(dx < 0 ? 1 : -1);
		else if (e.pointerType === 'touch' && !moved) chrome = !chrome;
	}
	function onDbl(e: MouseEvent) {
		if (cur?.kind !== 'image') return;
		if (Math.abs(v.scale - fit) < 0.001) {
			const p = rel(e.clientX, e.clientY);
			zoomTo(1, p.x, p.y);
		} else toFit();
	}
	function onWheel(e: WheelEvent) {
		if (cur?.kind !== 'image' || !(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		const p = rel(e.clientX, e.clientY);
		zoomTo(v.scale * wheelFactor(e.deltaY, e.deltaMode), p.x, p.y, false);
	}
	$effect(() => {
		const el = stage;
		if (!el) return;
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});
	// Swipe between non-image media (videos, files) on touch.
	let swipe: { x: number; y: number } | null = null;

	const label = $derived(cur ? `${cur.name}${list.length > 1 ? `, ${index + 1} of ${list.length}` : ''}` : '');
</script>

<svelte:window onkeydown={onKey} />

{#if cur}
	<div bind:this={dialog} class="media-viewer z-modal fixed inset-0 flex flex-col text-white" class:no-chrome={!chrome} role="dialog" aria-modal="true" aria-label={label} data-testid="media-viewer">
		<div class="bar flex items-center gap-1 px-3 py-2">
			<div class="min-w-0 flex-1">
				<p class="truncate text-base" data-testid="media-name">{cur.name}</p>
				<p class="text-xs opacity-70">
					{#if cur.size}{formatBytes(cur.size)}{/if}{#if cur.size && list.length > 1}<span aria-hidden="true"> · </span>{/if}{#if list.length > 1}<span data-testid="media-position">{index + 1} of {list.length}</span>{/if}
				</p>
			</div>
			<a class="icon-btn text-white hover:bg-white/10" href={downloadUrl(cur.url)} download={cur.name} aria-label="Download {cur.name}" data-testid="media-download"><Download size={18} aria-hidden="true" /></a>
			<a class="icon-btn text-white hover:bg-white/10" href={cur.openUrl ?? cur.url} target="_blank" rel="noopener noreferrer" aria-label="Open in a new tab"><ExternalLink size={18} aria-hidden="true" /></a>
			{#if cur.kind === 'image'}
				<span class="mx-1 h-5 w-px bg-white/20" aria-hidden="true"></span>
				<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Zoom out" disabled={v.scale <= MIN_ZOOM + 0.0001} onclick={() => zoomTo(stepZoom(v.scale, -1))}><ZoomOut size={18} aria-hidden="true" /></button>
				<button type="button" class="h-8 min-w-14 rounded-sm px-1 text-sm tabular-nums hover:bg-white/10" aria-label="Zoom {zoomLabel(v.scale)}, reset to fit" title="Reset to fit" onclick={() => toFit()} data-testid="media-zoom">{zoomLabel(v.scale)}</button>
				<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Zoom in" disabled={v.scale >= MAX_ZOOM - 0.0001} onclick={() => zoomTo(stepZoom(v.scale, 1))}><ZoomIn size={18} aria-hidden="true" /></button>
				<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label={fitMode ? 'Actual size' : 'Fit to screen'} onclick={() => (fitMode ? toActual() : toFit())}>
					{#if fitMode}<Maximize2 size={18} aria-hidden="true" />{:else}<Minimize2 size={18} aria-hidden="true" />{/if}
				</button>
			{/if}
			<span class="mx-1 h-5 w-px bg-white/20" aria-hidden="true"></span>
			<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Close" onclick={closeMedia} data-autofocus><X size={20} aria-hidden="true" /></button>
		</div>

		<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
		<div
			bind:this={stage}
			bind:clientWidth={stageW}
			bind:clientHeight={stageH}
			class="stage relative min-h-0 flex-1 overflow-hidden"
			class:can-pan={cur.kind === 'image' && zoomed}
			class:panning={dragging}
			onpointerdown={onDown}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointercancel={onUp}
			ondblclick={onDbl}
			ontouchstart={(e) => cur?.kind !== 'image' && e.touches.length === 1 && (swipe = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY })}
			ontouchend={(e) => {
				if (!swipe) return;
				const t = e.changedTouches[0]!;
				const dx = t.clientX - swipe.x;
				if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(t.clientY - swipe.y) * 1.5) go(dx < 0 ? 1 : -1);
				swipe = null;
			}}
			onclick={(e) => e.target === e.currentTarget && cur?.kind !== 'image' && closeMedia()}
			data-testid="media-stage"
		>
			{#key cur.id}
				{#if cur.kind === 'image'}
					<img
						src={cur.url}
						alt={cur.name}
						draggable="false"
						class="media-img absolute top-1/2 left-1/2 max-w-none select-none"
						class:animate
						style:width={nat.w ? `${nat.w}px` : undefined}
						style:height={nat.h ? `${nat.h}px` : undefined}
						style:transform="translate(-50%, -50%) translate({v.x}px, {v.y}px) scale({v.scale})"
						style:visibility={nat.w ? 'visible' : 'hidden'}
						onload={(e) => {
							const im = e.currentTarget as HTMLImageElement;
							nat = { w: im.naturalWidth, h: im.naturalHeight };
						}}
						data-testid="media-image"
						data-scale={v.scale}
					/>
				{:else if cur.kind === 'video'}
					<div class="absolute inset-0 flex items-center justify-center p-4">
						<VideoPlayer bind:this={player} src={cur.url} name={cur.name} />
					</div>
				{:else}
					<div class="absolute inset-0 flex items-center justify-center p-4">
						<div class="flex w-72 flex-col items-center gap-3 rounded-lg bg-white/10 p-6 text-center" data-testid="media-file-card">
							{#if cur.kind === 'pdf'}<FileText size={40} aria-hidden="true" />{:else}<FileIcon size={40} aria-hidden="true" />{/if}
							<p class="w-full truncate text-base">{cur.name}</p>
							<p class="text-sm opacity-70">{cur.kind === 'pdf' ? 'PDF document' : cur.type || 'File'}{cur.size ? ` · ${formatBytes(cur.size)}` : ''}</p>
							<div class="flex gap-2">
								<a class="btn btn-primary" href={downloadUrl(cur.url)} download={cur.name}><Download size={14} aria-hidden="true" /> Download</a>
								{#if cur.kind === 'pdf'}<a class="btn btn-subtle text-white" href={cur.openUrl ?? cur.url} target="_blank" rel="noopener noreferrer">Open</a>{/if}
							</div>
						</div>
					</div>
				{/if}
			{/key}

			{#if list.length > 1}
				<button type="button" class="nav icon-btn absolute top-1/2 left-3 size-11 -translate-y-1/2 rounded-full bg-black/40 text-white hover:bg-black/60" aria-label="Previous" onclick={() => go(-1)}><ChevronLeft size={26} aria-hidden="true" /></button>
				<button type="button" class="nav icon-btn absolute top-1/2 right-3 size-11 -translate-y-1/2 rounded-full bg-black/40 text-white hover:bg-black/60" aria-label="Next" onclick={() => go(1)}><ChevronRight size={26} aria-hidden="true" /></button>
			{/if}
		</div>

		{#if list.length > 1}
			<div class="bar strip flex justify-center gap-2 overflow-x-auto px-3 py-2" role="group" aria-label="All media">
				{#each list as m, i (m.id)}
					<button
						type="button"
						class="thumb relative h-12 w-16 shrink-0 overflow-hidden rounded-sm border-2 bg-black/40"
						class:current={i === index}
						aria-label="Show {m.name}"
						aria-current={i === index ? 'true' : undefined}
						onclick={() => (viewer.index = i)}
						data-testid="media-thumb"
					>
						{#if m.kind === 'image'}
							<img src={m.url} alt="" loading="lazy" class="size-full object-cover" />
						{:else if m.kind === 'video'}
							<video src={m.url} preload="metadata" muted class="size-full object-cover" aria-hidden="true"></video>
							<span class="absolute inset-0 flex items-center justify-center"><Play size={14} aria-hidden="true" /></span>
						{:else}
							<span class="flex size-full items-center justify-center"><FileIcon size={16} aria-hidden="true" /></span>
						{/if}
					</button>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<style>
	.media-viewer {
		background: rgb(10 12 16 / 0.92);
	}
	.bar {
		background: rgb(0 0 0 / 0.35);
		transition: opacity 200ms ease;
	}
	.no-chrome .bar,
	.no-chrome .nav {
		opacity: 0;
		pointer-events: none;
	}
	.stage {
		touch-action: none;
	}
	.can-pan {
		cursor: grab;
	}
	.panning {
		cursor: grabbing;
	}
	.media-img {
		transform-origin: center;
		will-change: transform;
	}
	.media-img.animate {
		transition: transform 180ms cubic-bezier(0.2, 0, 0, 1);
	}
	.thumb {
		border-color: transparent;
		opacity: 0.6;
	}
	.thumb.current,
	.thumb:hover {
		border-color: white;
		opacity: 1;
	}
	@media (prefers-reduced-motion: reduce) {
		.media-img.animate,
		.bar {
			transition: none;
		}
	}
</style>
