<!--
	Onboarding cards (live recon row 148): one card at a time pointing at a part of the screen, with Next, Back
	and Skip. Focus stays in the card; Escape skips. Starts by itself once per person (see tour.ts) and again from
	the profile menu. Motion (the card's pop and the spotlight's slide) stops with prefers-reduced-motion.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { findTarget, markTourSeen, placeCard, shouldAutoStart, TOUR_STEPS, type Box } from './tour';
	import { tourState } from './tourState.svelte';

	let step = $state(0);
	let rect = $state<Box | null>(null);
	let card: HTMLDivElement | undefined = $state();
	let cardSize = $state({ width: 320, height: 180 });
	let view = $state({ width: 1280, height: 800 });
	let prevFocus: Element | null = null;
	const n = TOUR_STEPS.length;
	const cur = $derived(TOUR_STEPS[step]!);
	const pos = $derived(placeCard(rect, cardSize, view));

	function storage(): Storage | null {
		try {
			return localStorage;
		} catch {
			return null;
		}
	}

	// First visit: start once the space page has drawn its toolbar (a short wait), unless something else is open.
	let autoDone = false;
	$effect(() => {
		const path = page.url.pathname;
		if (autoDone || tourState.open) return;
		const ok = () => shouldAutoStart({ storage: storage(), webdriver: navigator.webdriver === true, width: window.innerWidth, path });
		if (!ok()) return;
		const t = setTimeout(() => {
			if (autoDone || tourState.open || !ok() || document.querySelector('[role="dialog"]')) return;
			autoDone = true;
			tourState.open = true;
		}, 900);
		return () => clearTimeout(t);
	});

	// Opening: remember focus, mark the tour as seen, start at the first card.
	let wasOpen = false;
	$effect(() => {
		const open = tourState.open;
		if (open && !wasOpen) {
			prevFocus = document.activeElement;
			step = 0;
			markTourSeen(storage());
		}
		if (!open && wasOpen) (prevFocus as HTMLElement | null)?.focus?.();
		wasOpen = open;
	});

	function measure() {
		view = { width: window.innerWidth, height: window.innerHeight };
		const el = findTarget(document, cur.target);
		if (!el) {
			rect = null;
			return;
		}
		const r = el.getBoundingClientRect();
		rect = { top: r.top, left: r.left, width: r.width, height: r.height };
		if (card) cardSize = { width: card.offsetWidth, height: card.offsetHeight };
	}

	// Each card: bring its target into view, measure, focus the main button; follow resizes and scrolls.
	$effect(() => {
		if (!tourState.open) return;
		void step;
		const el = findTarget(document, cur.target);
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
		measure();
		tick().then(() => {
			measure();
			card?.querySelector<HTMLElement>('[data-tour-primary]')?.focus();
		});
		const on = () => measure();
		window.addEventListener('resize', on);
		window.addEventListener('scroll', on, true);
		return () => {
			window.removeEventListener('resize', on);
			window.removeEventListener('scroll', on, true);
		};
	});

	function close() {
		tourState.open = false;
	}
	function next() {
		if (step < n - 1) step++;
		else close();
	}
	function back() {
		if (step > 0) step--;
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
			return;
		}
		if (e.key === 'Tab' && card) {
			const f = [...card.querySelectorAll<HTMLElement>('button:not([disabled])')];
			if (!f.length) return;
			const first = f[0]!;
			const last = f[f.length - 1]!;
			if (e.shiftKey && document.activeElement === first) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first.focus();
			} else if (!card.contains(document.activeElement)) {
				e.preventDefault();
				first.focus();
			}
		}
	}
</script>

{#if tourState.open}
	<!-- Clicks outside the card do nothing (the tour ends with Skip, Escape or Done). -->
	<div class="z-overlay fixed inset-0" aria-hidden="true"></div>
	{#if rect}
		<div
			class="tour-spot z-overlay pointer-events-none fixed rounded-md"
			style="top:{rect.top - 4}px;left:{rect.left - 4}px;width:{rect.width + 8}px;height:{rect.height + 8}px"
			aria-hidden="true"
			data-testid="tour-spot"
		></div>
	{:else}
		<div class="bg-overlay z-overlay pointer-events-none fixed inset-0" aria-hidden="true"></div>
	{/if}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={card}
		role="dialog"
		aria-modal="true"
		aria-labelledby="tour-title"
		aria-describedby="tour-text"
		tabindex="-1"
		class="tour-card motion-pop z-modal fixed flex w-80 max-w-[calc(100vw-32px)] flex-col gap-2 rounded-md border border-line bg-raised p-4 text-fg shadow-overlay"
		style="top:{pos.top}px;left:{pos.left}px"
		data-testid="tour-card"
		data-step={cur.id}
		data-side={pos.side}
		onkeydown={onKey}
	>
		<p class="text-xs text-muted" aria-live="polite">{step + 1} of {n}</p>
		<h2 id="tour-title" class="text-md font-semibold">{cur.title}</h2>
		<p id="tour-text" class="text-sm">{cur.text}</p>
		<div class="mt-2 flex items-center gap-2">
			<button class="btn btn-subtle mr-auto" onclick={close}>Skip tour</button>
			{#if step > 0}<button class="btn btn-secondary" onclick={back}>Back</button>{/if}
			<button class="btn btn-primary" data-tour-primary onclick={next}>{step < n - 1 ? 'Next' : 'Done'}</button>
		</div>
	</div>
{/if}

<style>
	.tour-spot {
		box-shadow: 0 0 0 9999px var(--ba-overlay);
		outline: 2px solid var(--color-focus);
		transition:
			top 200ms ease,
			left 200ms ease,
			width 200ms ease,
			height 200ms ease;
	}
	.tour-card {
		transition:
			top 200ms ease,
			left 200ms ease;
	}
	@media (prefers-reduced-motion: reduce) {
		.tour-spot,
		.tour-card {
			transition: none;
		}
	}
</style>
