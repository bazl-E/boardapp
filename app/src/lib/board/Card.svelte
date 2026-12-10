<!--
	A board card. The link covers the whole card (it stays the drag handle and keeps the card's accessible name);
	the visible content sits on top without pointer events, except its own controls: the hover actions (edit, ...),
	the parent tag menu and the sub-task toggle, which stay reachable with the keyboard.
-->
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
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { CalendarClock, ChevronRight, CircleCheck, Ellipsis, Flag, ListChecks, Pencil } from '@lucide/svelte';
	import CardCover from './CardCover.svelte';
	import { cardCoverMode } from './covers';
	import { coverFor } from '@boardapp/shared/cover';
	import { fold } from '#lib/ui/motion.js';
	import { dotsFor } from './daysInColumn';
	import type { CardField } from './view';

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
		cover = false,
		hide = [],
		editing = false,
		onedit,
		onsave,
		oncancel,
		onmenu,
		onparentmenu,
		onopenitem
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
		/** The board's automatic cover (setting "Card covers": the first image). A picked cover shows either way. */
		cover?: boolean;
		/** Default fields the board's view hides. */
		hide?: CardField[];
		/** Inline summary editor open. */
		editing?: boolean;
		/** Hover actions; left out for readers. */
		onedit?: () => void;
		onsave?: (title: string) => void;
		oncancel?: () => void;
		onmenu?: (anchor: HTMLElement) => void;
		/** The parent tag's menu (open, change, remove parent). */
		onparentmenu?: (anchor: HTMLElement, parent: Item) => void;
		/** Opens a sub-task from the expanded list. */
		onopenitem?: (it: Item, e: MouseEvent) => void;
	} = $props();
	/** The cover a person picked, from the space settings (shared/cover.ts). */
	const picked = $derived(coverFor(space.config.covers, item.id));
	const dots = $derived(days == null ? 0 : dotsFor(days));
	const daysText = $derived(days == null ? '' : `${Math.floor(days)} ${Math.floor(days) === 1 ? 'day' : 'days'} in this column`);
	const shown = (f: CardField) => !hide.includes(f);

	const ctx = getSpaceCtx();
	/** Jira shows the parent epic as a lozenge under the summary. */
	const epic = $derived.by(() => {
		if (!item.parentId) return undefined;
		const p = ctx?.items?.find((x) => x.id === item.parentId);
		return p?.type === 'Epic' ? p : undefined;
	});
	const flagged = $derived(isFlagged(item));
	const priority = $derived(space.priorities.find((p) => p.id === item.priorityId));
	const labels = $derived(shown('labels') ? displayLabels(item.labels) : []);
	const overdue = $derived(!!item.dueDate && item.dueDate < todayIso() && item.state === 'OPEN');
	const resolved = $derived(item.state === 'CLOSED');
	const done = $derived(space.statuses.find((s) => s.id === item.statusId)?.category === 'done');
	const showPoints = $derived(item.points != null && featureOn(space.config, 'estimation') && shown('points'));
	const aria = $derived(
		[
			item.key,
			item.title,
			item.type,
			priority ? `${priority.name} priority` : null,
			item.assignees.length ? `assigned to ${item.assignees.map((a) => a.name ?? a.login).join(' and ')}` : 'unassigned',
			item.points != null && featureOn(space.config, 'estimation') ? `${item.points} points` : null,
			flagged ? 'flagged' : null,
			done ? 'done' : null
		]
			.filter(Boolean)
			.join(', ')
	);

	/* Sub-tasks listed under the card (row 178). */
	let open = $state(false);
	const children = $derived(open ? (ctx?.items ?? []).filter((x) => x.parentId === item.id) : []);

	/* Inline summary editor (row 9). */
	let draft = $state('');
	let ta: HTMLTextAreaElement | undefined = $state();
	$effect(() => {
		if (editing) {
			draft = item.title;
			queueMicrotask(() => (ta?.focus(), ta?.select()));
		}
	});
	function save() {
		const t = draft.replace(/\s+/g, ' ').trim();
		if (!t || t === item.title) return oncancel?.();
		onsave?.(t.slice(0, 256));
	}
	function onEditKey(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			save();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			oncancel?.();
		}
	}
</script>

<div
	data-tour-item
	class="group/card relative flex min-h-16 flex-col rounded-sm shadow-raised motion-fast transition-colors
		{flagged ? 'border-l-[3px] border-flagged-edge bg-flagged-bg' : selected ? 'border border-accent bg-selected' : 'bg-raised hover:bg-hover'}
		{flashBy ? 'live-flash' : ''}"
	style:box-shadow={stripe && !flagged ? `inset 4px 0 0 ${stripe}` : undefined}
	data-card={item.key}
>
	{#if editing}
		<form class="flex flex-col gap-1.5 p-2" onsubmit={(e) => (e.preventDefault(), save())}>
			<textarea
				bind:this={ta}
				bind:value={draft}
				class="input min-h-16 resize-none text-sm"
				aria-label={`Summary of ${item.key}`}
				maxlength="256"
				onkeydown={onEditKey}
			></textarea>
			<span class="flex justify-end gap-1">
				<button type="button" class="btn btn-subtle btn-sm" onclick={() => oncancel?.()}>Cancel</button>
				<button type="submit" class="btn btn-primary btn-sm">Save</button>
			</span>
		</form>
	{:else}
		<a {href} draggable="false" onclick={onopen} aria-label={aria} title={item.title} class="absolute inset-0 rounded-sm outline-offset-[-2px]" data-stripe={stripe ?? undefined}></a>
		<div class="pointer-events-none relative flex flex-1 flex-col gap-1.5 p-2">
			{#if cardCoverMode(cover, picked).show !== 'none'}<CardCover iid={item.id} auto={cover} {picked} />{/if}
			<span class="line-clamp-2 text-sm font-medium {onmenu ? 'pr-12' : ''}" aria-hidden="true">{item.title}</span>
			<!-- The card's own controls sit right-aligned and narrow, so the middle of a card always opens it. -->
			{#if labels.length || (epic && shown('epic'))}
				<span class="flex items-center gap-1 overflow-hidden" style="max-height:20px">
					<span class="flex min-w-0 flex-1 gap-1 overflow-hidden">
						{#each labels.slice(0, 2) as l (l.name)}<span aria-hidden="true"><LabelChip label={l} /></span>{/each}
						{#if labels.length > 2}<span class="text-xs text-muted" aria-hidden="true">+{labels.length - 2}</span>{/if}
					</span>
					{#if epic && shown('epic')}
						{#if onparentmenu}
							<button
								type="button"
								class="pointer-events-auto max-w-[35%] shrink-0 truncate rounded-xs bg-type-epic/15 px-1 text-xs font-semibold text-type-epic uppercase hover:underline"
								aria-label={`Parent ${epic.key} ${epic.title}, actions`}
								aria-haspopup="menu"
								title={`Parent: ${epic.key} ${epic.title}`}
								onclick={(e) => onparentmenu(e.currentTarget, epic)}>{epic.title}</button
							>
						{:else}
							<span class="max-w-[35%] shrink-0 truncate rounded-xs bg-type-epic/15 px-1 text-xs font-semibold text-type-epic uppercase" title={`Parent: ${epic.key} ${epic.title}`}>{epic.title}</span>
						{/if}
					{/if}
				</span>
			{/if}
			{#if (item.dueDate && shown('due')) || (item.subIssues.total && shown('subtasks'))}
				<span class="flex items-center gap-3 text-xs text-muted">
					{#if item.dueDate && shown('due')}<span class="flex items-center gap-1 {overdue ? 'text-danger-text' : ''}" aria-hidden="true"><CalendarClock size={12} />{fmtDate(item.dueDate)}</span>{/if}
					{#if item.subIssues.total && shown('subtasks')}
						<button
							type="button"
							class="pointer-events-auto -mr-1 ml-auto flex items-center gap-1 rounded-xs px-1 hover:bg-btn-secondary"
							aria-expanded={open}
							aria-label={`${open ? 'Hide' : 'Show'} sub-tasks of ${item.key}, ${item.subIssues.completed} of ${item.subIssues.total} done`}
							onclick={() => (open = !open)}
							><ChevronRight size={12} class="chev" /><ListChecks size={12} />{item.subIssues.completed}/{item.subIssues.total}</button
						>
					{/if}
				</span>
			{/if}
			{#if open}
				<ul class="pointer-events-auto flex flex-col gap-0.5 rounded-xs bg-sunken p-1" transition:fold aria-label={`Sub-tasks of ${item.key}`}>
					{#each children as c (c.id)}
						<li>
							<a href={`/s/${space.key}/item/${c.number}`} class="flex items-center gap-1.5 rounded-xs px-1 py-0.5 text-xs hover:bg-hover" onclick={(e) => onopenitem?.(c, e)}>
								<ItemKey itemKey={c.key} compact done={c.state === 'CLOSED'} />
								<span class="min-w-0 flex-1 truncate">{c.title}</span>
								<StatusLozenge status={space.statuses.find((s) => s.id === c.statusId)} />
							</a>
						</li>
					{:else}
						<li class="px-1 text-xs text-muted">The sub-tasks are not on this space's list.</li>
					{/each}
				</ul>
			{/if}
			{#if extras.length}
				<span class="flex flex-col gap-0.5 text-xs text-muted" data-card-extras aria-hidden="true">
					{#each extras as x (x.id)}<span class="truncate">{x.label}: <span class="text-fg">{x.value}</span></span>{/each}
				</span>
			{/if}
			<span class="flex items-center gap-1.5" aria-hidden="true">
				<TypeIcon type={item.type} />
				{#if flagged}<Flag size={12} class="fill-current text-flagged-icon" aria-label="Flagged" />{/if}
				<ItemKey itemKey={item.key} compact done={resolved} />
				<span class="flex-1"></span>
				{#if days != null}
					<span class="flex items-center gap-0.5" title={daysText} aria-label={daysText} role="img" data-testid="days-in-column" data-days={Math.floor(days)}>
						{#each [0, 1, 2, 3] as d (d)}<span class="inline-block size-1.5 rounded-full {d < dots ? (dots === 4 ? 'bg-danger' : 'bg-muted') : 'bg-line'}"></span>{/each}
					</span>
				{/if}
				{#if done}<CircleCheck size={14} class="text-success" data-testid="done-tick" />{/if}
				{#if showPoints}<span class="min-w-5 rounded-pill bg-btn-secondary px-1.5 text-center text-xs tabular-nums">{item.points}</span>{/if}
				{#if shown('priority')}<PriorityIcon {priority} all={space.priorities} />{/if}
				{#if item.assignees.length && shown('assignee')}
					<span class="flex -space-x-1">{#each item.assignees.slice(0, 2) as a (a.login)}<Avatar user={a} size={20} />{/each}</span>
				{/if}
			</span>
		</div>
		{#if onmenu}
			<span class="card-actions reveal absolute top-1 right-1 flex gap-0.5 rounded-sm bg-raised opacity-0 shadow-raised group-hover/card:opacity-100 group-focus-within/card:opacity-100">
				{#if onedit}<button type="button" class="icon-btn size-6" aria-label={`Edit summary of ${item.key}`} title="Edit summary" onclick={() => onedit()}><Pencil size={13} /></button>{/if}
				<button type="button" class="icon-btn size-6" aria-label={`Actions for ${item.key}`} title="More actions" aria-haspopup="menu" onclick={(e) => onmenu(e.currentTarget)}><Ellipsis size={14} /></button>
			</span>
		{/if}
	{/if}
	{#if flashBy}
		<span class="absolute -top-2 right-2 rounded-xs bg-inverse-bg px-1 text-xs text-inverse-text">Updated by {flashBy}</span>
	{/if}
</div>

<style>
	.card-actions {
		transition: opacity 150ms ease-out;
	}
	@media (hover: none) {
		.card-actions {
			opacity: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.card-actions {
			transition: none;
		}
	}
</style>
