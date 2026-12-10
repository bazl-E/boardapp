<!-- A work item opened from the board, backlog or list. Two layouts, chosen per person in the item's layout menu
     (row 54): the side panel (default; full screen on phones; drag the left edge, or focus it and use the arrow keys,
     to resize, the width saved per person in this browser) or a centered dialog over a dimmed page (Escape or a click
     on the backdrop closes it; focus stays inside). Both show the same ItemView, and the URL behaves the same. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import ItemView from './ItemView.svelte';
	import { X } from '@lucide/svelte';
	import { ui } from '#lib/ui.svelte.js';
	import { clampWidth, keyResize, loadWidth, PANEL_MIN, panelWidthKey } from './panelWidth';
	import { layout, loadItemLayout } from './layout.svelte';
	import { fadeInChildren, fromRight, lastInputWasKey, motionMs, MOTION_MS } from '#lib/ui/motion.js';

	let { sid, item, onclose }: { sid: string; item: Item | undefined; onclose: () => void } = $props();

	const login = $derived(ui.me?.user.login ?? '');
	$effect(() => loadItemLayout(login));
	const modal = $derived(layout.value === 'modal');

	/** Another modal dialog is open (a dialog of the item view, a confirm): Escape belongs to it. */
	const otherDialog = () => [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some((d) => d !== box);
	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		if (otherDialog()) return;
		const t = e.target as HTMLElement;
		if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
		onclose();
	}

	/* Resize (row 55). Phones (under 768 px) keep the full-screen panel. */
	let vw = $state(typeof window === 'undefined' ? 1280 : window.innerWidth);
	let saved = $state<number | null>(null);
	$effect(() => {
		try {
			saved = loadWidth(localStorage.getItem(panelWidthKey(login)));
		} catch {
			saved = null;
		}
	});
	let aside: HTMLElement | undefined = $state();
	const desktop = $derived(vw >= 768);
	const width = $derived(saved === null ? null : clampWidth(saved, vw));
	function save(w: number) {
		saved = w;
		try {
			localStorage.setItem(panelWidthKey(login), String(w));
		} catch {
			/* private window: the width lasts until reload */
		}
	}
	let dragging = $state(false);
	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		e.preventDefault();
		dragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!dragging) return;
		saved = clampWidth(vw - e.clientX, vw);
	}
	function up() {
		if (!dragging) return;
		dragging = false;
		if (saved !== null) save(saved);
	}
	function key(e: KeyboardEvent) {
		const cur = width ?? aside?.getBoundingClientRect().width ?? PANEL_MIN;
		const next = keyResize(e.key, e.shiftKey, cur, vw);
		if (next === null) return;
		e.preventDefault();
		save(next);
	}

	/* Centered dialog: focus moves in when it opens, stays inside (Tab wraps) and goes back where it was on close. */
	let box: HTMLElement | undefined = $state();
	$effect(() => {
		if (!modal || !box) return;
		const prev = document.activeElement as HTMLElement | null;
		box.focus();
		return () => prev?.focus?.();
	});
	function trap(e: KeyboardEvent) {
		if (e.key !== 'Tab' || !box) return;
		// A dialog opened from the item view keeps its own focus.
		const owner = (e.target as HTMLElement).closest('[role="dialog"]');
		if (owner && owner !== box) return;
		const f = [...box.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
			(x) => x.offsetParent !== null || x === document.activeElement
		);
		if (!f.length) return;
		const first = f[0]!;
		const last = f[f.length - 1]!;
		if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first.focus();
		}
	}
	const label = $derived(item ? `${item.key} details` : 'Work item');

	/*
	 * Motion (replica/wave5/polish.md). The side panel slides in from the right edge and out the same way after a
	 * click (gated: a panel open when the page loads is simply there). Switching layouts swaps at once. While it
	 * slides out it is inert and loses its test id and label, so the page behaves as if it closed at once. The
	 * centered dialog fades its backdrop and scales in (motion-backdrop, motion-modal) and closes at once.
	 * Opening another item in an open panel fades the new content in (pointer only: j and k stay instant).
	 */
	let switchedAt = Number.NEGATIVE_INFINITY;
	let prevModal: boolean | undefined;
	$effect.pre(() => {
		if (prevModal !== undefined && prevModal !== modal) switchedAt = performance.now();
		prevModal = modal;
	});
	const offOnSwitch = () => performance.now() - switchedAt < 100;
	function leaving(e: Event) {
		const el = e.currentTarget as HTMLElement;
		el.removeAttribute('data-testid');
		el.removeAttribute('aria-label');
		el.setAttribute('aria-hidden', 'true');
		el.inert = true;
	}
	let shownId: number | string | undefined;
	$effect(() => {
		const id = item?.id;
		const host = modal ? box : aside;
		if (shownId !== undefined && id !== undefined && id !== shownId && host && !lastInputWasKey()) fadeInChildren(host, motionMs(MOTION_MS.fast));
		shownId = id;
	});
</script>

<svelte:window onkeydown={onKey} bind:innerWidth={vw} />

{#snippet content()}
	{#if item}
		{#key item.id}
			<ItemView {sid} iid={item.id} preview={item} {onclose} />
		{/key}
	{:else}
		<div class="flex items-center justify-end p-2"><button class="icon-btn" aria-label="Close" onclick={onclose}><X size={18} /></button></div>
		<div class="p-6">
			<h2 class="mb-2 text-lg">Work item not found</h2>
			<p class="text-muted">It may have been deleted or moved to another space.</p>
		</div>
	{/if}
{/snippet}

{#if modal}
	<div class="motion-backdrop bg-overlay z-panel fixed inset-0" aria-hidden="true" onclick={onclose} data-testid="item-backdrop"></div>
	<div class="z-panel pointer-events-none fixed inset-0 flex items-start justify-center p-4 pt-[5vh] max-md:p-0">
		<div
			bind:this={box}
			role="dialog"
			aria-modal="true"
			aria-label={label}
			tabindex="-1"
			onkeydown={trap}
			class="motion-modal pointer-events-auto flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-raised shadow-overlay focus:outline-none max-md:h-full max-md:max-w-none max-md:rounded-none"
			data-testid="item-panel"
			data-layout="modal"
			data-item-dialog
		>
			{@render content()}
		</div>
	</div>
{:else}
	<aside
		bind:this={aside}
		class="w-panel z-panel fixed top-[var(--ba-size-topbar)] right-0 bottom-0 flex flex-col border-l border-line bg-raised shadow-panel max-md:inset-0 max-md:w-full {dragging ? 'select-none' : ''}"
		style={desktop && width !== null ? `width: ${width}px` : undefined}
		aria-label={label}
		data-testid="item-panel"
		data-layout="panel"
		transition:fromRight|global={{ off: offOnSwitch }}
		onoutrostart={leaving}
	>
		{#if desktop}
			<!-- A focusable separator with a value is the ARIA window splitter pattern (interactive), which Svelte does not know. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize the panel"
				aria-valuemin={PANEL_MIN}
				aria-valuemax={Math.floor(vw * 0.85)}
				aria-valuenow={Math.round(width ?? aside?.getBoundingClientRect().width ?? PANEL_MIN)}
				tabindex="0"
				class="group absolute top-0 bottom-0 -left-1.5 z-10 flex w-3 cursor-col-resize justify-center focus-visible:outline-none"
				onpointerdown={down}
				onpointermove={move}
				onpointerup={up}
				onpointercancel={up}
				onkeydown={key}
				ondblclick={() => {
					saved = null;
					try {
						localStorage.removeItem(panelWidthKey(login));
					} catch {
						/* storage blocked */
					}
				}}
				title="Drag to resize. Double-click to reset."
			>
				<span class="h-full w-0.5 bg-transparent group-hover:bg-accent group-focus-visible:bg-accent {dragging ? 'bg-accent' : ''}"></span>
			</div>
		{/if}
		{@render content()}
	</aside>
{/if}
