<!-- Row 27: the board's Insights side panel: sprint progress, open work per person, items stuck longest in their column. -->
<script lang="ts">
	import type { Item, SpaceDetail, Sprint } from '@boardapp/shared';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { X } from '@lucide/svelte';
	import { progressOf, stuckOf, workloadOf } from './insights';

	let {
		space,
		items,
		sprint,
		usePoints,
		daysOf,
		loadingDays,
		onopen,
		onclose
	}: {
		space: SpaceDetail;
		items: Item[];
		sprint: Sprint | null;
		usePoints: boolean;
		daysOf: (it: Item) => number | null;
		loadingDays: boolean;
		onopen: (it: Item) => void;
		onclose: () => void;
	} = $props();
	const p = $derived(progressOf(items, space.statuses, usePoints));
	const loads = $derived(workloadOf(items, space.statuses));
	const stuck = $derived(stuckOf(items, space.statuses, daysOf));
	const unit = $derived(p.points ? 'points' : 'items');
	const pct = (v: number) => (p.total ? (v / p.total) * 100 : 0);
</script>

<aside class="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto rounded-md border border-line bg-raised p-3 max-md:w-full" aria-label="Insights">
	<div class="flex items-center">
		<h2 class="text-sm font-semibold">Insights</h2>
		<button class="icon-btn ml-auto size-7" aria-label="Close insights" onclick={onclose}><X size={16} /></button>
	</div>
	<section aria-labelledby="ins-progress">
		<h3 id="ins-progress" class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{sprint ? `Sprint progress: ${sprint.title}` : 'Progress'}</h3>
		<div class="flex h-2 overflow-hidden rounded-pill bg-btn-secondary" role="img" aria-label={`${p.done} of ${p.total} ${unit} done`}>
			<span class="meter bg-success" style:width={`${pct(p.done)}%`}></span>
			<span class="meter bg-accent" style:width={`${pct(p.inprogress)}%`}></span>
		</div>
		<p class="mt-1 text-xs text-muted" data-testid="insights-progress">{p.done} done, {p.inprogress} in progress, {p.todo} to do ({unit})</p>
	</section>
	<section aria-labelledby="ins-load">
		<h3 id="ins-load" class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Open work by person</h3>
		<ul class="flex flex-col gap-1" aria-labelledby="ins-load">
			{#each loads as l (l.user?.login ?? '')}
				<li class="flex items-center gap-2 text-sm">
					<Avatar user={l.user} size={20} /><span class="min-w-0 flex-1 truncate">{l.user ? (l.user.name ?? l.user.login) : 'Unassigned'}</span>
					<span class="tabular-nums text-muted">{l.open} {l.open === 1 ? 'item' : 'items'}{usePoints && l.points ? `, ${l.points} pts` : ''}</span>
				</li>
			{:else}<li class="text-sm text-muted">No open work on the board.</li>{/each}
		</ul>
	</section>
	<section aria-labelledby="ins-stuck">
		<h3 id="ins-stuck" class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Longest in their column</h3>
		{#if loadingDays && !stuck.length}<p class="text-sm text-muted">Reading the status history…</p>
		{:else}
			<ul class="flex flex-col gap-1" aria-labelledby="ins-stuck">
				{#each stuck as s (s.item.id)}
					<li>
						<button class="flex w-full items-center gap-2 rounded-sm px-1 text-left text-sm hover:bg-hover" onclick={() => onopen(s.item)}>
							<span class="font-mono text-xs text-muted">{s.item.key}</span><span class="min-w-0 flex-1 truncate">{s.item.title}</span>
							<span class="tabular-nums text-xs text-muted">{Math.floor(s.days)} d</span>
						</button>
					</li>
				{:else}<li class="text-sm text-muted">Nothing has waited a day or more.</li>{/each}
			</ul>
		{/if}
	</section>
</aside>
