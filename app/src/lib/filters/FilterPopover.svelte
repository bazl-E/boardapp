<!--
	The Filter popover on the board, backlog and search: tabs Basic (a field list you can reorder, pin and extend,
	with each field's values on the right), Advanced (condition rows joined with AND or OR) and Query (the query
	language). All three read and write the same URL filter state.
-->
<script lang="ts">
	import type { Item, SpaceDetail, User } from '@boardapp/shared';
	import { toggleIn, type UrlFilter } from '#lib/filterUrl.js';
	import { facets } from './apply';
	import {
		ALL_FIELDS,
		COND_FIELDS,
		FIELD_LABEL,
		conditionsToFilter,
		facetsToQuery,
		fieldActive,
		filterToConditions,
		loadFieldPrefs,
		moveField,
		orderedFields,
		saveFieldPrefs,
		type CondField,
		type Condition,
		type FieldId,
		type FieldPrefs
	} from './fields';
	import MoreFilters from './MoreFilters.svelte';
	import QueryInput from '#lib/query/QueryInput.svelte';
	import { completionContext, queryProblem } from '#lib/query/context.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { Ellipsis, GripVertical, ListFilter, Pin, Plus, X } from '@lucide/svelte';
	import { ui } from '#lib/ui.svelte.js';

	let {
		space,
		items,
		allItems = items,
		f,
		set,
		count,
		showSprints = false
	}: { space: SpaceDetail; items: Item[]; allItems?: Item[]; f: UrlFilter; set: (next: UrlFilter) => void; count: number; showSprints?: boolean } = $props();

	const patch = (p: Partial<UrlFilter>) => set({ ...f, ...p });
	const fx = $derived(facets(items, allItems));
	const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];

	let open = $state(false);
	let root: HTMLDivElement | undefined = $state();
	let tab = $state<'basic' | 'advanced' | 'query'>('basic');
	let prefs = $state<FieldPrefs>({ fields: [], pinned: [] });
	$effect(() => {
		prefs = loadFieldPrefs();
	});
	const shown = $derived(orderedFields(prefs));
	const addable = $derived(ALL_FIELDS.filter((x) => !prefs.fields.includes(x)));
	let current = $state<FieldId | 'space' | null>(null);
	let needle = $state('');
	let adding = $state(false);
	let rowMenu = $state<FieldId | null>(null);
	let dragged: FieldId | null = null;

	function update(p: FieldPrefs) {
		prefs = p;
		saveFieldPrefs(p);
	}
	const togglePin = (id: FieldId) => update({ ...prefs, pinned: prefs.pinned.includes(id) ? prefs.pinned.filter((x) => x !== id) : [...prefs.pinned, id] });
	const removeField = (id: FieldId) => {
		update({ fields: prefs.fields.filter((x) => x !== id), pinned: prefs.pinned.filter((x) => x !== id) });
		if (current === id) current = null;
		rowMenu = null;
	};
	const addField = (id: FieldId) => {
		update({ ...prefs, fields: [...prefs.fields, id] });
		current = id;
		adding = false;
	};
	function onDrop(to: FieldId) {
		if (dragged && dragged !== to) update({ ...prefs, fields: moveField(prefs.fields, dragged, to) });
		dragged = null;
	}

	function onDoc(e: MouseEvent) {
		// composedPath is fixed at dispatch, so a click on something that unmounts itself (a menu item) still counts as inside.
		if (open && root && !e.composedPath().includes(root)) open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (!open || e.key !== 'Escape') return;
		if (document.activeElement?.closest('[role="listbox"]')) return; // the query autocomplete closes first
		open = false;
		(root?.querySelector('button') as HTMLButtonElement | null)?.focus();
	}

	/* Advanced */
	let join = $state<'and' | 'or'>('and');
	let conds = $state<Condition[]>([]);
	const sprintsOpen = $derived(space.sprints.filter((s) => s.state !== 'closed'));
	function options(field: CondField): { id: string; name: string }[] {
		switch (field) {
			case 'type': return TYPES.map((t) => ({ id: t, name: t }));
			case 'status': return space.statuses.map((s) => ({ id: s.id, name: s.name }));
			case 'priority': return space.priorities.map((p) => ({ id: p.id, name: p.name }));
			case 'assignee': return [{ id: 'me', name: 'Me' }, ...fx.people.map((u) => ({ id: u.login, name: u.name ?? u.login }))];
			case 'reporter': return fx.reporters.map((u) => ({ id: u.login, name: u.name ?? u.login }));
			case 'labels': return fx.labels.map((l) => ({ id: l.name, name: l.name }));
			case 'parent': return fx.epics.map((e) => ({ id: e.id, name: `${e.key} ${e.title}` }));
			case 'sprint': return sprintsOpen.map((s) => ({ id: s.id, name: s.title }));
			case 'version': return fx.versions.map((v) => ({ id: v, name: v }));
			case 'component': return fx.components.map((c) => ({ id: c, name: c }));
		}
	}
	function display(field: CondField, v: string): string {
		if (field === 'parent') return fx.epics.find((e) => e.id === v)?.key ?? v;
		return options(field).find((o) => o.id === v)?.name ?? v;
	}
	const COND_LABEL: Record<CondField, string> = { ...FIELD_LABEL, parent: 'Parent' } as Record<CondField, string>;
	function applyAdvanced() {
		const next = conditionsToFilter(conds, join, (fl) => options(fl).map((o) => o.id), display);
		const keep: UrlFilter = { text: f.text, custom: f.custom, recentlyUpdated: f.recentlyUpdated };
		set({ ...keep, ...next });
	}

	/* Query */
	let draft = $state('');
	const qctx = $derived(completionContext([space], allItems, fx.people.map((u) => u.login)));
	const problem = $derived(draft.trim() ? queryProblem(draft, space, ui.me?.user.login) : null);
	function applyQuery() {
		if (problem) return;
		const { rest } = facetsToQuery(f, space, allItems);
		set({ ...rest, query: draft.trim() || undefined });
	}

	function switchTab(t: typeof tab) {
		if (t === 'query') draft = facetsToQuery(f, space, allItems).query;
		if (t === 'advanced') {
			conds = filterToConditions(f);
			if (!conds.length) conds = [{ field: 'type', op: 'is', value: '' }];
		}
		tab = t;
	}
	const TABS: [typeof tab, string][] = [
		['basic', 'Basic'],
		['advanced', 'Advanced'],
		['query', 'Query']
	];
</script>

<svelte:document onclick={onDoc} onkeydown={onKey} />

{#snippet head(text: string)}<div class="px-3 pt-2 text-xs font-semibold text-muted">{text}</div>{/snippet}
{#snippet check(checked: boolean, label: string, onclick: () => void, icon?: import('svelte').Snippet)}
	{#if !needle || label.toLowerCase().includes(needle.toLowerCase())}
		<label class="menu-item cursor-pointer">
			<input type="checkbox" {checked} onchange={onclick} />
			{#if icon}{@render icon()}{/if}
			<span class="truncate">{label}</span>
		</label>
	{/if}
{/snippet}
{#snippet person(u: Pick<User, 'login' | 'name' | 'avatarUrl'>, on: boolean, toggle: () => void)}
	{#if !needle || (u.name ?? u.login).toLowerCase().includes(needle.toLowerCase())}
		<label class="menu-item cursor-pointer">
			<input type="checkbox" checked={on} onchange={toggle} aria-label={u.name ?? u.login} />
			<Avatar user={u} size={18} /><span class="truncate">{u.name ?? u.login}</span>
		</label>
	{/if}
{/snippet}
{#snippet values(id: FieldId, title: boolean)}
	{#if id === 'type'}
		{#if title}{@render head('Work type')}{/if}
		{#each TYPES as ty (ty)}
			{#snippet ic()}<TypeIcon type={ty} label={false} />{/snippet}
			{@render check(f.types?.includes(ty) ?? false, ty, () => patch({ types: toggleIn(f.types, ty) }), ic)}
		{/each}
	{:else if id === 'priority'}
		{#if title}{@render head('Priority')}{/if}
		{#each space.priorities as p (p.id)}
			{#snippet ic()}<PriorityIcon priority={p} all={space.priorities} />{/snippet}
			{@render check(f.priorities?.includes(p.id) ?? false, p.name, () => patch({ priorities: toggleIn(f.priorities, p.id) }), ic)}
		{/each}
		{@render check(f.priorities?.includes('none') ?? false, 'No priority', () => patch({ priorities: toggleIn(f.priorities, 'none') }))}
	{:else if id === 'status'}
		{#if title}{@render head('Status')}{/if}
		{#each space.statuses as s (s.id)}
			{@render check(f.statuses?.includes(s.id) ?? false, s.name, () => patch({ statuses: toggleIn(f.statuses, s.id) }))}
		{/each}
	{:else if id === 'assignee'}
		{#if title}{@render head('Assignee')}{/if}
		{@render check(f.assignees?.includes('me') ?? false, 'Me', () => patch({ assignees: toggleIn(f.assignees, 'me') }))}
		{#each fx.people as u (u.login)}{@render person(u, f.assignees?.includes(u.login) ?? false, () => patch({ assignees: toggleIn(f.assignees, u.login) }))}{/each}
		{@render check(f.assignees?.includes('unassigned') ?? false, 'Unassigned', () => patch({ assignees: toggleIn(f.assignees, 'unassigned') }))}
	{:else if id === 'labels'}
		{#if fx.labels.length}
			{#if title}{@render head('Label')}{/if}
			{#each fx.labels as l (l.name)}
				{#snippet ic()}<LabelChip label={l} />{/snippet}
				{#if !needle || l.name.toLowerCase().includes(needle.toLowerCase())}
					<label class="menu-item cursor-pointer">
						<input type="checkbox" checked={f.labels?.includes(l.name) ?? false} onchange={() => patch({ labels: toggleIn(f.labels, l.name) })} aria-label={l.name} />
						{@render ic()}
					</label>
				{/if}
			{/each}
		{:else if !title}<p class="px-3 py-2 text-sm text-muted">No labels in this view.</p>{/if}
	{:else if id === 'parent'}
		{#if fx.epics.length}
			{#if title}{@render head('Epic')}{/if}
			{#each fx.epics as e (e.id)}
				{@render check(f.parents?.includes(e.id) ?? false, `${e.key} ${e.title}`, () => patch({ parents: toggleIn(f.parents, e.id) }))}
			{/each}
			{@render check(f.parents?.includes('none') ?? false, 'No epic', () => patch({ parents: toggleIn(f.parents, 'none') }))}
		{:else if !title}<p class="px-3 py-2 text-sm text-muted">No epics in this space.</p>{/if}
	{:else if id === 'component'}
		{#if fx.components.length}
			{#if title}{@render head('Component')}{/if}
			{#each fx.components as c (c)}
				{@render check(f.components?.includes(c) ?? false, c, () => patch({ components: toggleIn(f.components, c) }))}
			{/each}
		{:else if !title}<p class="px-3 py-2 text-sm text-muted">No components yet.</p>{/if}
	{:else if id === 'version'}
		{#if fx.versions.length}
			{#if title}{@render head('Version')}{/if}
			{#each fx.versions as v (v)}
				{@render check(f.versions?.includes(v) ?? false, v, () => patch({ versions: toggleIn(f.versions, v) }))}
			{/each}
			{@render check(f.versions?.includes('none') ?? false, 'No version', () => patch({ versions: toggleIn(f.versions, 'none') }))}
		{:else if !title}<p class="px-3 py-2 text-sm text-muted">No versions yet.</p>{/if}
	{:else if id === 'sprint'}
		{#if showSprints || !title}
			{#if title}{@render head('Sprint')}{/if}
			{#each sprintsOpen as s (s.id)}
				{@render check(f.sprints?.includes(s.id) ?? false, s.title, () => patch({ sprints: toggleIn(f.sprints, s.id) }))}
			{/each}
			{@render check(f.sprints?.includes('none') ?? false, 'Backlog', () => patch({ sprints: toggleIn(f.sprints, 'none') }))}
		{/if}
	{:else if id === 'flagged'}
		{#if title}{@render head('Flagged')}{/if}
		{@render check(f.flagged === true, 'Only flagged', () => patch({ flagged: f.flagged === true ? undefined : true }))}
		{@render check(f.flagged === false, 'Not flagged', () => patch({ flagged: f.flagged === false ? undefined : false }))}
	{:else if id === 'due'}
		{#if title}{@render head('Due date')}{/if}
		{@render check(f.due?.includes('overdue') ?? false, 'Overdue', () => patch({ due: toggleIn(f.due, 'overdue') as UrlFilter['due'] }))}
		{@render check(f.due?.includes('thisWeek') ?? false, 'Due this week', () => patch({ due: toggleIn(f.due, 'thisWeek') as UrlFilter['due'] }))}
		{@render check(f.due?.includes('none') ?? false, 'No due date', () => patch({ due: toggleIn(f.due, 'none') as UrlFilter['due'] }))}
	{:else}
		<MoreFilters {f} {patch} reporters={fx.reporters} only={id} />
	{/if}
{/snippet}

<div class="relative" bind:this={root}>
	<button type="button" class="btn btn-sm {count ? 'bg-selected text-link' : 'btn-subtle'}" aria-haspopup="dialog" aria-expanded={open} aria-label="Filter" onclick={() => (open = !open)}>
		<ListFilter size={14} /> Filter{count ? ` (${count})` : ''}
	</button>
	{#if open}
		<div role="dialog" aria-label="Filter" class="z-dropdown absolute top-full left-0 mt-1 flex w-[min(560px,calc(100vw-24px))] flex-col rounded-md border border-line bg-raised shadow-overlay">
			<div class="flex gap-1 border-b border-line px-2 pt-2" role="tablist" aria-label="Filter mode">
				{#each TABS as [id, label] (id)}
					<button role="tab" aria-selected={tab === id} class="-mb-px border-b-2 px-3 py-1.5 text-sm {tab === id ? 'border-accent font-semibold text-link' : 'border-transparent text-muted hover:text-fg'}" onclick={() => switchTab(id)}>{label}</button>
				{/each}
			</div>

			{#if tab === 'basic'}
				<div class="flex max-h-[420px] min-h-0 max-sm:flex-col">
					<div class="flex w-48 shrink-0 flex-col border-r border-line py-1 max-sm:w-full max-sm:border-r-0 max-sm:border-b">
						<ul class="flex flex-col overflow-auto max-sm:max-h-40" aria-label="Filter fields">
							<li>
								<button class="menu-item w-full {current === null ? 'bg-selected text-link' : ''}" aria-pressed={current === null} onclick={() => { current = null; needle = ''; }}>All fields</button>
							</li>
							<li>
								<button class="menu-item w-full {current === 'space' ? 'bg-selected text-link' : ''}" aria-pressed={current === 'space'} onclick={() => { current = 'space'; needle = ''; }}>
									<span title="Always pinned" aria-hidden="true"><Pin size={12} class="text-muted" /></span> Space
								</button>
							</li>
							{#each shown as id (id)}
								<li
									class="group relative flex items-center"
									draggable="true"
									ondragstart={() => (dragged = id)}
									ondragover={(e) => e.preventDefault()}
									ondrop={(e) => { e.preventDefault(); onDrop(id); }}
									data-field={id}
								>
									<span class="cursor-grab px-1 text-muted" aria-hidden="true"><GripVertical size={12} /></span>
									<button class="menu-item min-w-0 flex-1 pl-0 {current === id ? 'bg-selected text-link' : ''}" aria-pressed={current === id} onclick={() => { current = id; needle = ''; }}>
										<span class="truncate">{FIELD_LABEL[id]}</span>
										{#if fieldActive(f, id)}<span class="ml-auto size-1.5 rounded-full bg-accent" aria-label="(set)"></span>{/if}
									</button>
									<button class="icon-btn size-6 {prefs.pinned.includes(id) ? 'text-link' : 'text-muted opacity-60 group-hover:opacity-100'}" aria-label={`${prefs.pinned.includes(id) ? 'Unpin' : 'Pin'} ${FIELD_LABEL[id]}`} aria-pressed={prefs.pinned.includes(id)} onclick={() => togglePin(id)}><Pin size={12} /></button>
									<button class="icon-btn size-6 text-muted" aria-label={`${FIELD_LABEL[id]} field actions`} aria-expanded={rowMenu === id} onclick={() => (rowMenu = rowMenu === id ? null : id)}><Ellipsis size={12} /></button>
									{#if rowMenu === id}
										<div role="menu" class="absolute top-full right-0 z-10 w-36 rounded-md border border-line bg-raised py-1 shadow-overlay">
											<button role="menuitem" class="menu-item w-full text-danger-text" onclick={() => removeField(id)}>Remove field</button>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
						<div class="relative mt-auto border-t border-line px-2 pt-1">
							<button class="btn btn-subtle btn-sm w-full justify-start" aria-expanded={adding} onclick={() => (adding = !adding)} disabled={!addable.length}><Plus size={14} /> Add field</button>
							{#if adding}
								<div role="menu" aria-label="Add field" class="absolute bottom-full left-2 z-10 max-h-64 w-44 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay">
									{#each addable as id (id)}<button role="menuitem" class="menu-item w-full" onclick={() => addField(id)}>{FIELD_LABEL[id]}</button>{/each}
								</div>
							{/if}
						</div>
					</div>
					<div class="min-w-0 flex-1 overflow-auto py-1">
						{#if current === 'space'}
							<label class="menu-item"><input type="checkbox" checked disabled aria-label={space.name} /> {space.name}</label>
							<p class="px-3 text-xs text-muted">This view shows one space. Search across spaces from the search page.</p>
						{:else if current}
							{#if current !== 'created' && current !== 'updated' && current !== 'points' && current !== 'watching' && current !== 'flagged'}
								<div class="px-2 pb-1"><input class="input h-7 text-sm" placeholder={`Search ${FIELD_LABEL[current].toLowerCase()}`} aria-label={`Search ${FIELD_LABEL[current]} values`} bind:value={needle} /></div>
							{/if}
							{@render values(current, false)}
						{:else}
							{#each ['type', 'priority', 'status', 'labels', 'parent', 'component', 'version', 'sprint', 'flagged', 'due'] as const as id (id)}{@render values(id, true)}{/each}
							<MoreFilters {f} {patch} reporters={fx.reporters} />
						{/if}
					</div>
				</div>
				<div class="flex items-center border-t border-line px-2 py-1.5">
					<button class="btn btn-subtle btn-sm" onclick={() => set({ text: f.text })}><X size={14} /> Clear all</button>
				</div>
			{:else if tab === 'advanced'}
				<div class="flex flex-col gap-2 p-3">
					<div class="flex items-center gap-2 text-sm">
						Match
						<select class="input h-7 w-auto py-0 text-sm" aria-label="Join conditions with" bind:value={join}>
							<option value="and">all conditions (AND)</option>
							<option value="or">any condition (OR)</option>
						</select>
					</div>
					{#each conds as c, i (i)}
						<div class="flex flex-wrap items-center gap-1" role="group" aria-label={`Condition ${i + 1}`}>
							{#if i > 0}<span class="w-9 text-xs font-semibold text-muted uppercase">{join}</span>{:else}<span class="w-9 text-xs text-muted">Where</span>{/if}
							<select class="input h-7 w-auto py-0 text-sm" aria-label="Field" bind:value={c.field} onchange={() => (c.value = '')}>
								{#each COND_FIELDS as fl (fl)}<option value={fl}>{COND_LABEL[fl]}</option>{/each}
							</select>
							<select class="input h-7 w-auto py-0 text-sm" aria-label="Operator" bind:value={c.op}>
								<option value="is">is</option>
								<option value="isNot">is not</option>
							</select>
							<select class="input h-7 min-w-0 flex-1 py-0 text-sm" aria-label="Value" bind:value={c.value}>
								<option value="">Choose…</option>
								{#each options(c.field) as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
							</select>
							<button class="icon-btn size-7" aria-label={`Remove condition ${i + 1}`} onclick={() => (conds = conds.filter((_, j) => j !== i))}><X size={14} /></button>
						</div>
					{/each}
					<div class="flex items-center gap-2">
						<button class="btn btn-subtle btn-sm" onclick={() => (conds = [...conds, { field: 'status', op: 'is', value: '' }])}><Plus size={14} /> Add condition</button>
						<button class="btn btn-primary btn-sm ml-auto" onclick={applyAdvanced}>Apply</button>
					</div>
					<p class="text-xs text-muted">OR across different fields is saved as a query, so you can refine it on the Query tab.</p>
				</div>
			{:else}
				<div class="flex flex-col gap-2 p-3">
					<QueryInput bind:value={draft} ctx={qctx} {problem} label="Filter query" placeholder="type = Bug AND assignee = currentUser()" onsubmit={applyQuery} />
					<div class="flex items-center gap-2">
						<button class="btn btn-subtle btn-sm" onclick={() => { draft = ''; applyQuery(); }}>Clear</button>
						<button class="btn btn-primary btn-sm ml-auto" disabled={!!problem} onclick={applyQuery}>Apply</button>
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>
