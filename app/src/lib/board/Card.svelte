<script lang="ts">
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { isFlagged } from '@boardapp/shared';
	import { fmtDate, todayIso } from '$lib/board';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import LabelChip from '$lib/ui/LabelChip.svelte';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import { CalendarClock, Flag, ListChecks } from '@lucide/svelte';

	let {
		item,
		space,
		href,
		flashBy,
		selected = false,
		onopen
	}: { item: Item; space: SpaceDetail; href: string; flashBy?: string; selected?: boolean; onopen: (e: MouseEvent) => void } = $props();

	const ctx = getSpaceCtx();
	/** Jira shows the parent epic as a lozenge under the summary. */
	const epic = $derived.by(() => {
		if (!item.parentId) return undefined;
		const p = ctx?.items?.find((x) => x.id === item.parentId);
		return p?.type === 'Epic' ? p : undefined;
	});
	const flagged = $derived(isFlagged(item));
	const priority = $derived(space.priorities.find((p) => p.id === item.priorityId));
	const labels = $derived(item.labels.filter((l) => l.name !== 'flagged' && !l.name.startsWith('component:')));
	const overdue = $derived(!!item.dueDate && item.dueDate < todayIso() && item.state === 'OPEN');
	const resolved = $derived(item.state === 'CLOSED');
	const aria = $derived(
		[
			item.key,
			item.title,
			item.type,
			priority ? `${priority.name} priority` : null,
			item.assignees.length ? `assigned to ${item.assignees.map((a) => a.name ?? a.login).join(' and ')}` : 'unassigned',
			item.points != null ? `${item.points} points` : null,
			flagged ? 'flagged' : null
		]
			.filter(Boolean)
			.join(', ')
	);
</script>

<a
	{href}
	draggable="false"
	onclick={onopen}
	aria-label={aria}
	class="relative flex min-h-16 flex-col gap-1.5 rounded-sm p-2 shadow-raised outline-offset-[-2px] motion-fast transition-colors
		{flagged ? 'border-l-[3px] border-flagged-edge bg-flagged-bg' : selected ? 'border border-accent bg-selected' : 'bg-raised hover:bg-hover'}
		{flashBy ? 'live-flash' : ''}"
>
	<span class="line-clamp-2 text-sm font-medium" title={item.title}>{item.title}</span>
	{#if labels.length || epic}
		<span class="flex flex-wrap gap-1 overflow-hidden" style="max-height:20px">
			{#each labels.slice(0, 2) as l (l.name)}<LabelChip label={l} />{/each}
			{#if labels.length > 2}<span class="text-xs text-muted">+{labels.length - 2}</span>{/if}
			{#if epic}<span class="max-w-40 truncate rounded-xs bg-type-epic/15 px-1 text-xs font-semibold text-type-epic uppercase" title={`Parent: ${epic.key} ${epic.title}`}>{epic.title}</span>{/if}
		</span>
	{/if}
	{#if item.dueDate || item.subIssues.total}
		<span class="flex items-center gap-3 text-xs text-muted">
			{#if item.dueDate}<span class="flex items-center gap-1 {overdue ? 'text-danger-text' : ''}"><CalendarClock size={12} />{fmtDate(item.dueDate)}</span>{/if}
			{#if item.subIssues.total}<span class="flex items-center gap-1"><ListChecks size={12} />{item.subIssues.completed}/{item.subIssues.total}</span>{/if}
		</span>
	{/if}
	<span class="flex items-center gap-1.5">
		<TypeIcon type={item.type} />
		{#if flagged}<Flag size={12} class="fill-current text-flagged-icon" aria-label="Flagged" />{/if}
		<span class="font-mono text-xs text-muted {resolved ? 'line-through' : ''}">{item.key}</span>
		<span class="flex-1"></span>
		{#if item.points != null}<span class="min-w-5 rounded-pill bg-btn-secondary px-1.5 text-center text-xs tabular-nums">{item.points}</span>{/if}
		<PriorityIcon {priority} all={space.priorities} />
		{#if item.assignees.length}
			<span class="flex -space-x-1">{#each item.assignees.slice(0, 2) as a (a.login)}<Avatar user={a} size={20} />{/each}</span>
		{/if}
	</span>
	{#if flashBy}
		<span class="absolute -top-2 right-2 rounded-xs bg-inverse-bg px-1 text-xs text-inverse-text">Updated by {flashBy}</span>
	{/if}
</a>
