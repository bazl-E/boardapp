<!-- A card's cover image: asks for the item's attachments only once the card is near the viewport. -->
<script lang="ts">
	import { api } from '#lib/api.js';
	import { cachedCover, loadCover, onCoverForgotten } from './covers';

	let { iid }: { iid: string } = $props();
	let el: HTMLSpanElement | undefined = $state();
	let cover = $state<{ url: string; name: string } | null>(null);
	let failed = $state(false);
	/** Bumped when this item's cover is forgotten (an upload or delete in the item view), so the card reads it again. */
	let version = $state(0);

	$effect(() => onCoverForgotten((x) => x === iid && ((failed = false), version++)));

	$effect(() => {
		void version;
		const node = el;
		const id = iid;
		const hit = cachedCover(id);
		cover = hit?.cover ?? null;
		if (!node || hit) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (!entries.some((e) => e.isIntersecting)) return;
				io.disconnect();
				void loadCover(id, async (x) => (await api('GET /items/:iid/attachments', { params: { iid: x } })).attachments).then((c) => (cover = c));
			},
			{ rootMargin: '200px' }
		);
		io.observe(node);
		return () => io.disconnect();
	});
</script>

<span bind:this={el} class="block" data-card-cover>
	{#if cover && !failed}
		<img src={cover.url} alt="" loading="lazy" decoding="async" class="block h-28 w-full rounded-xs object-cover" onerror={() => (failed = true)} data-testid="card-cover" />
	{/if}
</span>
