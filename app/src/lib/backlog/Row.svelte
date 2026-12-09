<script lang="ts">
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { isFlagged } from '@boardapp/shared';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '$lib/ui/StatusLozenge.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import LabelChip from '$lib/ui/LabelChip.svelte';
	import { Flag } from '@lucide/svelte';

	let {
		item,
		space,
		href,
		selected,
		active,
		flashBy,
		epic,
		onclick
	}: { item: Item; space: SpaceDetail; href: string; selected: boolean; active: boolean; flashBy?: string; epic?: Item; onclick: (e: MouseEvent) => void } = $props();
	const labels = $derived(item.labels.filter((l) => l.name !== 'flagged' && !l.name.startsWith('component:')).slice(0, 2));
</script>

<a
	{href}
	draggable="false"
	{onclick}
	aria-selected={selected}
	class="h-row flex items-center gap-2 border-b border-line px-3 text-base outline-offset-[-2px] last:border-b-0
		{selected ? 'bg-selected' : active ? 'bg-hover' : isFlagged(item) ? 'bg-flagged-bg' : 'bg-raised hover:bg-hover'} {flashBy ? 'live-flash' : ''}"
	title={flashBy ? `Updated by ${flashBy}` : undefined}
>
	<TypeIcon type={item.type} />
	{#if isFlagged(item)}<Flag size={12} class="fill-current text-flagged-icon" aria-label="Flagged" />{/if}
	<span class="w-16 shrink-0 font-mono text-xs text-muted {item.state === 'CLOSED' ? 'line-through' : ''}">{item.key}</span>
	<span class="min-w-0 flex-1 truncate">{item.title}</span>
	{#if epic}<span class="max-w-32 truncate rounded-xs bg-type-epic/15 px-1.5 text-xs font-semibold text-type-epic uppercase max-lg:hidden" title={`Epic: ${epic.title}`}>{epic.title}</span>{/if}
	<span class="flex gap-1 max-md:hidden">{#each labels as l (l.name)}<LabelChip label={l} />{/each}</span>
	<span class="max-sm:hidden"><StatusLozenge status={space.statuses.find((s) => s.id === item.statusId)} /></span>
	<span class="w-6 text-center text-xs tabular-nums text-muted">{item.points ?? ''}</span>
	<span class="w-4"><PriorityIcon priority={space.priorities.find((p) => p.id === item.priorityId)} all={space.priorities} /></span>
	<span class="w-6">{#if item.assignees[0]}<Avatar user={item.assignees[0]} size={22} />{/if}</span>
</a>
