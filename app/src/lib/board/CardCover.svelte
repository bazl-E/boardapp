<!-- A card's cover (picked image, colour or gradient, else the first image when the board's automatic covers are on).
     A picked colour shows at once; images ask for the item's attachments only once the card is near the viewport. -->
<script lang="ts">
	import { api } from '#lib/api.js';
	import type { CoverChoice } from '@boardapp/shared/cover';
	import { cachedCover, cardCoverMode, loadCover, onCoverForgotten, type CoverView } from './covers';
	import { COVER_NAMES, coverBackground } from './coverStyle';

	let { iid, auto = true, picked }: { iid: string; auto?: boolean; picked?: CoverChoice | null } = $props();
	const mode = $derived(cardCoverMode(auto, picked));
	let el: HTMLSpanElement | undefined = $state();
	let cover = $state<CoverView | null>(null);
	let failed = $state(false);
	/** Bumped when this item's cover is forgotten (an upload, delete or cover change), so the card reads it again. */
	let version = $state(0);

	$effect(() => onCoverForgotten((x) => x === iid && ((failed = false), version++)));

	$effect(() => {
		void version;
		if (mode.show !== 'load') return;
		const node = el;
		const id = iid;
		const pick = picked ?? null;
		const hit = cachedCover(id, Date.now(), pick);
		cover = hit?.cover ?? null;
		if (!node || hit) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (!entries.some((e) => e.isIntersecting)) return;
				io.disconnect();
				void loadCover(id, (x) => api('GET /items/:iid/attachments', { params: { iid: x } }), pick).then((c) => (cover = c));
			},
			{ rootMargin: '200px' }
		);
		io.observe(node);
		return () => io.disconnect();
	});
</script>

<span bind:this={el} class="block" data-card-cover>
	{#if mode.show === 'color'}
		<span class="block h-10 w-full rounded-xs" style:background={coverBackground(mode.color)} role="img" aria-label={`Cover: ${COVER_NAMES[mode.color]}`} data-testid="card-cover-color" data-cover={mode.color}></span>
	{:else if mode.show === 'none'}
		<!-- nothing -->
	{:else if cover && 'color' in cover}
		<span class="block h-10 w-full rounded-xs" style:background={coverBackground(cover.color)} role="img" aria-label={`Cover: ${COVER_NAMES[cover.color]}`} data-testid="card-cover-color" data-cover={cover.color}></span>
	{:else if cover && !failed}
		<img src={cover.url} alt="" loading="lazy" decoding="async" class="block h-28 w-full rounded-xs object-cover" onerror={() => (failed = true)} data-testid="card-cover" />
	{/if}
</span>
