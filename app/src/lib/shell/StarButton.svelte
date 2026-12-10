<!-- Star toggle for a space or an item (D1, per person). Shows in the top bar's Starred menu and the For you page. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { fetchStars, isStarred, starsKey, toggleStar, type StarTarget } from '#lib/shell/stars.js';
	import { Star } from '@lucide/svelte';

	let { target, name, class: cls = 'icon-btn size-7', size = 14 }: { target: StarTarget; name: string; class?: string; size?: number } = $props();
	const qc = useQueryClient();
	const stars = createQuery(() => ({ queryKey: starsKey, queryFn: fetchStars, staleTime: 60_000 }));
	const on = $derived(isStarred(stars.data?.stars, target.kind, target.targetId));
</script>

<button class={cls} aria-pressed={on} aria-label={on ? `Remove star from ${name}` : `Star ${name}`} title={on ? 'Starred' : 'Star'} onclick={() => toggleStar(qc, target)}>
	<Star {size} class={on ? 'fill-current text-priority-medium' : ''} />
</button>
