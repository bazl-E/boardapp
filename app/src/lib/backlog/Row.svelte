<!--
	A backlog row. Fields can be hidden from the view settings. Double-click (or the right-click menu) edits
	summary, assignee, priority, parent and estimate in place: Enter saves, Escape cancels.
-->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import { featureOn } from '#lib/settings/tabs.js';
	import type { Item, SpaceDetail } from '@boardapp/shared';
	import { displayLabels, isFlagged } from '@boardapp/shared';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { Flag } from '@lucide/svelte';
	import type { EditField } from './bulk';


	let {
		item,
		space,
		href,
		selected,
		active,
		flashBy,
		epic,
		onclick,
		hidden = [],
		oncontextmenu,
		editing = null,
		epics = [],
		people = [],
		onsave,
		oncancel,
		onedit,
		selectable = false,
		onselect,
		compact = false
	}: {
		item: Item;
		space: SpaceDetail;
		href: string;
		selected: boolean;
		active: boolean;
		flashBy?: string;
		epic?: Item;
		onclick: (e: MouseEvent) => void;
		hidden?: string[];
		oncontextmenu?: (e: MouseEvent) => void;
		editing?: EditField | null;
		epics?: Item[];
		people?: Item['assignees'];
		onsave?: (field: EditField, value: string | number | null) => void;
		oncancel?: () => void;
		onedit?: (field: EditField) => void;
		selectable?: boolean;
		onselect?: () => void;
		/** Compact density (backlog view settings): shorter rows, smaller text. */
		compact?: boolean;
	} = $props();
	const labels = $derived(displayLabels(item.labels).slice(0, 2));
	const show = (f: string) => !hidden.includes(f) && (f !== 'estimate' || featureOn(space.config, 'estimation'));
	let draft = $state<string | number | null>('');
	$effect(() => {
		if (!editing) return;
		draft =
			editing === 'title' ? item.title
			: editing === 'assignee' ? (item.assignees[0]?.login ?? '')
			: editing === 'priority' ? (item.priorityId ?? '')
			: editing === 'parent' ? (item.parentId ?? '')
			: (item.points?.toString() ?? '');
	});
	function save() {
		if (!editing) return;
		// bind:value on a number input yields a number (or null when empty), not a string.
		const v = String(draft ?? '').trim();
		if (editing === 'title' && !v) return oncancel?.();
		onsave?.(editing, editing === 'points' ? (v === '' ? null : Number(v)) : v === '' ? null : v);
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			oncancel?.();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			save();
		}
	}
	const focus = (el: HTMLElement) => {
		el.focus();
		if (el instanceof HTMLInputElement) el.select();
	};
	const LABEL: Record<EditField, string> = { title: 'Summary', assignee: 'Assignee', priority: 'Priority', parent: 'Parent', points: 'Estimate' };
</script>

<div class="relative flex items-stretch">
	{#if selectable}
		<label class="flex items-center border-b border-line bg-raised pl-2 {selected ? 'bg-selected' : ''}">
			<input type="checkbox" checked={selected} onchange={() => onselect?.()} aria-label={`Select ${item.key}`} />
		</label>
	{/if}
	<a
		{href}
		draggable="false"
		{onclick}
		{oncontextmenu}
		ondblclick={(e) => {
			e.preventDefault();
			onedit?.('title');
		}}
		aria-selected={selected}
		data-density={compact ? 'compact' : 'comfortable'}
		class="{compact ? 'h-8 text-sm' : 'h-row text-base'} flex min-w-0 flex-1 items-center gap-2 border-b border-line px-3 outline-offset-[-2px]
			{selected ? 'bg-selected' : active ? 'bg-hover' : isFlagged(item) ? 'bg-flagged-bg' : 'bg-raised hover:bg-hover'} {flashBy ? 'live-flash' : ''}"
		title={flashBy ? `Updated by ${flashBy}` : undefined}
	>
		{#if show('type')}<TypeIcon type={item.type} />{/if}
		{#if isFlagged(item)}<Flag size={12} class="fill-current text-flagged-icon" aria-label="Flagged" />{/if}
		<ItemKey itemKey={item.key} compact done={item.state === 'CLOSED'} class="min-w-16 shrink-0" />
		<span class="min-w-0 flex-1 truncate">{item.title}</span>
		{#if epic && show('epic')}<span class="max-w-32 truncate rounded-xs bg-type-epic/15 px-1.5 text-xs font-semibold text-type-epic uppercase max-lg:hidden" title={`Epic: ${epic.title}`}>{epic.title}</span>{/if}
		{#if show('labels')}<span class="flex gap-1 max-md:hidden">{#each labels as l (l.name)}<LabelChip label={l} />{/each}</span>{/if}
		{#if show('status')}<span class="max-sm:hidden"><StatusLozenge status={space.statuses.find((s) => s.id === item.statusId)} /></span>{/if}
		{#if show('estimate')}<span class="w-6 text-center text-xs tabular-nums text-muted" data-testid="row-points">{item.points ?? ''}</span>{/if}
		{#if show('priority')}<span class="w-4"><PriorityIcon priority={space.priorities.find((p) => p.id === item.priorityId)} all={space.priorities} /></span>{/if}
		{#if show('assignee')}<span class="w-6">{#if item.assignees[0]}<Avatar user={item.assignees[0]} size={22} />{/if}</span>{/if}
	</a>
	{#if editing}
		<form
			class="absolute inset-0 z-10 flex items-center gap-2 border border-accent bg-raised px-2"
			aria-label={`Edit ${LABEL[editing]} of ${item.key}`}
			onsubmit={(e) => {
				e.preventDefault();
				save();
			}}
		>
			<ItemKey itemKey={item.key} compact class="min-w-16 shrink-0" />
			<span class="text-xs text-muted">{LABEL[editing]}</span>
			{#if editing === 'title'}
				<input class="input h-7 flex-1" aria-label="Summary" bind:value={draft} onkeydown={key} use:focus />
			{:else if editing === 'points'}
				<input class="input h-7 w-24" type="number" min="0" step="any" aria-label="Estimate" bind:value={draft} onkeydown={key} use:focus />
			{:else}
				<select class="input h-7 flex-1" aria-label={LABEL[editing]} bind:value={draft} onkeydown={key} use:focus>
					{#if editing === 'assignee'}
						<option value="">Unassigned</option>
						{#each people as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
					{:else if editing === 'priority'}
						<option value="">No priority</option>
						{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
					{:else}
						<option value="">No parent</option>
						{#each epics as e (e.id)}<option value={e.id}>{e.key} {e.title}</option>{/each}
					{/if}
				</select>
			{/if}
			<button class="btn btn-primary btn-sm">Save</button>
			<button type="button" class="btn btn-subtle btn-sm" onclick={() => oncancel?.()}>Cancel</button>
		</form>
	{/if}
</div>
