<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import { featureOn } from '#lib/settings/tabs.js';
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { displayLabels, isFlagged } from '@boardapp/shared';
	import { fmtDate, todayIso } from '#lib/board.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { CalendarClock, Flag, ListChecks } from '@lucide/svelte';
	import CardCover from './CardCover.svelte';
	import { dotsFor } from './daysInColumn';

	let {
		item,
		space,
		href,
		flashBy,
		selected = false,
		onopen,
		extras = [],
		stripe = null,
		days = null,
		cover = false
	}: {
		item: Item;
		space: SpaceDetail;
		href: string;
		flashBy?: string;
		selected?: boolean;
		onopen: (e: MouseEvent) => void;
		/** Extra fields from the board's card layout (inventory 44). */
		extras?: { id: string; label: string; value: string }[];
		/** Card colour from the board's "colour cards by" setting. */
		stripe?: string | null;
		/** Days in the current column (board setting "Days in column"); null hides the dots. */
		days?: number | null;
		/** Show the first image attachment as a cover (board setting "Card covers"). */
		cover?: boolean;
	} = $props();
	const dots = $derived(days == null ? 0 : dotsFor(days));
	const daysText = $derived(days == null ? '' : `${Math.floor(days)} ${Math.floor(days) === 1 ? 'day' : 'days'} in this column`);

	const ctx = getSpaceCtx();
	/** Jira shows the parent epic as a lozenge under the summary. */
	const epic = $derived.by(() => {
		if (!item.parentId) return undefined;
		const p = ctx?.items?.find((x) => x.id === item.parentId);
		return p?.type === 'Epic' ? p : undefined;
	});
	const flagged = $derived(isFlagged(item));
	const priority = $derived(space.priorities.find((p) => p.id === item.priorityId));
	const labels = $derived(displayLabels(item.labels));
	const overdue = $derived(!!item.dueDate && item.dueDate < todayIso() && item.state === 'OPEN');
	const resolved = $derived(item.state === 'CLOSED');
	const aria = $derived(
		[
			item.key,
			item.title,
			item.type,
			priority ? `${priority.name} priority` : null,
			item.assignees.length ? `assigned to ${item.assignees.map((a) => a.name ?? a.login).join(' and ')}` : 'unassigned',
			item.points != null && featureOn(space.config, 'estimation') ? `${item.points} points` : null,
			flagged ? 'flagged' : null
		]
			.filter(Boolean)
			.join(', ')
	);
</script>

<a
	{href}
	data-tour-item
	draggable="false"
	onclick={onopen}
	aria-label={aria}
	class="relative flex min-h-16 flex-col gap-1.5 rounded-sm p-2 shadow-raised outline-offset-[-2px] motion-fast transition-colors
		{flagged ? 'border-l-[3px] border-flagged-edge bg-flagged-bg' : selected ? 'border border-accent bg-selected' : 'bg-raised hover:bg-hover'}
		{flashBy ? 'live-flash' : ''}"
	style:box-shadow={stripe && !flagged ? `inset 4px 0 0 ${stripe}` : undefined}
	data-stripe={stripe ?? undefined}
>
	{#if cover}<CardCover iid={item.id} />{/if}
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
	{#if extras.length}
		<span class="flex flex-col gap-0.5 text-xs text-muted" data-card-extras>
			{#each extras as x (x.id)}<span class="truncate">{x.label}: <span class="text-fg">{x.value}</span></span>{/each}
		</span>
	{/if}
	<span class="flex items-center gap-1.5">
		<TypeIcon type={item.type} />
		{#if flagged}<Flag size={12} class="fill-current text-flagged-icon" aria-label="Flagged" />{/if}
		<ItemKey itemKey={item.key} compact done={resolved} />
		<span class="flex-1"></span>
		{#if days != null}
			<span class="flex items-center gap-0.5" title={daysText} aria-label={daysText} role="img" data-testid="days-in-column" data-days={Math.floor(days)}>
				{#each [0, 1, 2, 3] as d (d)}<span class="inline-block size-1.5 rounded-full {d < dots ? (dots === 4 ? 'bg-danger' : 'bg-muted') : 'bg-line'}"></span>{/each}
			</span>
		{/if}
		{#if item.points != null && featureOn(space.config, 'estimation')}<span class="min-w-5 rounded-pill bg-btn-secondary px-1.5 text-center text-xs tabular-nums">{item.points}</span>{/if}
		<PriorityIcon {priority} all={space.priorities} />
		{#if item.assignees.length}
			<span class="flex -space-x-1">{#each item.assignees.slice(0, 2) as a (a.login)}<Avatar user={a} size={20} />{/each}</span>
		{/if}
	</span>
	{#if flashBy}
		<span class="absolute -top-2 right-2 rounded-xs bg-inverse-bg px-1 text-xs text-inverse-text">Updated by {flashBy}</span>
	{/if}
</a>
