<!-- Row 33: stand-up panel. Steps through the people on the board; the board shows only the current person's cards. -->
<script lang="ts">
	import Avatar from '#lib/ui/Avatar.svelte';
	import { ChevronLeft, ChevronRight, Timer, X } from '@lucide/svelte';
	import { clock, stepSpeaker, type Speaker } from './standup';

	let { speakers, at = $bindable(0), onend }: { speakers: Speaker[]; at: number; onend: () => void } = $props();
	const cur = $derived(speakers[at] ?? null);
	let minutes = $state(0);
	let left = $state(0);
	let timer: ReturnType<typeof setInterval> | undefined;
	function restart() {
		clearInterval(timer);
		left = minutes * 60;
		if (minutes > 0) timer = setInterval(() => (left = Math.max(0, left - 1)), 1000);
	}
	$effect(() => {
		void at;
		void minutes;
		restart();
		return () => clearInterval(timer);
	});
	const go = (d: 1 | -1) => (at = stepSpeaker(speakers.length, at, d));
	function key(e: KeyboardEvent) {
		if (e.key === 'ArrowRight') (e.preventDefault(), go(1));
		else if (e.key === 'ArrowLeft') (e.preventDefault(), go(-1));
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="flex flex-wrap items-center gap-2 rounded-md border border-line bg-raised px-3 py-2" aria-label="Stand-up" onkeydown={key}>
	<h2 class="text-sm font-semibold">Stand-up</h2>
	{#if cur}
		<button class="icon-btn size-7" aria-label="Previous person" disabled={at <= 0} onclick={() => go(-1)}><ChevronLeft size={16} /></button>
		<span class="flex items-center gap-2" aria-live="polite" data-testid="standup-current">
			<Avatar user={cur.user} size={24} />
			<span class="font-semibold">{cur.name}</span>
			<span class="text-xs text-muted">{at + 1} of {speakers.length} · {cur.count} {cur.count === 1 ? 'card' : 'cards'}</span>
		</span>
		<button class="icon-btn size-7" aria-label="Next person" disabled={at >= speakers.length - 1} onclick={() => go(1)}><ChevronRight size={16} /></button>
	{:else}
		<span class="text-sm text-muted">Nobody has a card on the board.</span>
	{/if}
	<label class="ml-auto flex items-center gap-1 text-sm text-muted"><Timer size={14} /> Timer
		<select class="input h-7 w-auto" bind:value={minutes} aria-label="Minutes per person">
			<option value={0}>Off</option>
			{#each [1, 2, 3, 5] as m (m)}<option value={m}>{m} min</option>{/each}
		</select>
	</label>
	{#if minutes > 0}<span class="tabular-nums text-sm {left === 0 ? 'font-semibold text-danger-text' : ''}" role="timer" aria-label="Time left">{left === 0 ? "Time's up" : clock(left)}</span>{/if}
	<button class="btn btn-secondary btn-sm" onclick={onend}><X size={14} /> End stand-up</button>
</section>
