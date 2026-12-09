<!-- S16: list view. A table of the space's items with a column chooser, sorting, inline edits and bulk actions. -->
<script lang="ts">
	import { featureOn } from '$lib/settings/tabs';
	import type { Item } from '@boardapp/shared';
	import { displayLabels, isFlagged } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { fmtDate, timeAgo } from '$lib/board';
	import { decodeFilter } from '$lib/filterUrl';
	import { applyFilter } from '$lib/filters/apply';
	import FilterBar from '$lib/filters/FilterBar.svelte';
	import BulkBar from '$lib/backlog/BulkBar.svelte';
	import ItemPanel from '$lib/item/ItemPanel.svelte';
	import { moveItem, patchItem, setField, usersFor } from '$lib/item/actions';
	import { COLUMNS, encodeSort, loadColumns, makeComparator, nextSort, parseSort, rangeIds, toggleColumn, type ColumnId } from '$lib/list/columns';
	import { GROUP_BYS, canRank, groupRows, isDone, moveColumn, nestChildren, rankMove, rowsAsText, type GroupBy } from '$lib/list/view';
	import { newRequestId, qk, replaceItem } from '$lib/queries';
	import { toast, toastError } from '$lib/toast.svelte';
	import { getSpaceCtx, openCreate, ui } from '$lib/ui.svelte';
	import Menu from '$lib/ui/Menu.svelte';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '$lib/ui/StatusLozenge.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import LabelChip from '$lib/ui/LabelChip.svelte';
	import { ArrowDown, ArrowUp, Columns3, Copy, Flag, Plus } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const me = $derived(ui.me?.user.login);
	const filter = $derived(decodeFilter(page.url.searchParams));
	const sort = $derived(parseSort(page.url.searchParams.get('sort')));
	const all = $derived(ctx.items ?? []);
	const titles = $derived(new Map(all.map((i) => [i.id, i.title])));
	// Sort a copy: with no filter applyFilter can hand back the cached items array itself. Sorting that in
	// place mutated the query cache and kept the same reference, so changing the sort never re-rendered.
	// View options in the URL (inventory 34, 79): done=hide, group=<field>, nest=1 (children under parents).
	const hideDone = $derived(page.url.searchParams.get('done') === 'hide');
	const groupBy = $derived((GROUP_BYS.find((g) => g.id === page.url.searchParams.get('group'))?.id ?? 'none') as GroupBy);
	const nest = $derived(page.url.searchParams.get('nest') === '1');
	function setParam(k: string, v: string | null) {
		const sp = new URLSearchParams(page.url.search);
		if (v) sp.set(k, v);
		else sp.delete(k);
		goto(`?${sp}`, { noScroll: true, keepFocus: true, replaceState: true });
	}
	const rows = $derived([...applyFilter(all, filter, space, me)].filter((i) => !hideDone || !isDone(i, space)).sort(makeComparator(sort, space, titles)));
	const display = $derived.by(() => {
		let offset = 0;
		return groupRows(rows, groupBy, space).map((g) => {
			const list = nest ? nestChildren(g.items) : g.items.map((item) => ({ item, depth: 0 }));
			const out = { ...g, list, offset };
			offset += list.length;
			return out;
		});
	});

	/* manual rank: drag a row, or Alt+Up/Down on a cell (plain list only: no sort, grouping or nesting) */
	const rankable = $derived(ctx.canWrite && canRank(sort, groupBy, nest));
	let dragRow = $state<number | null>(null);
	let dropRow = $state<number | null>(null);
	async function rankTo(from: number, to: number, focusCol?: number) {
		const it = rows[from];
		const m = rankMove(rows, from, to);
		if (!it || !m || !ctx.sid) return;
		const refocus = async () => {
			if (focusCol == null) return;
			await tick();
			(document.querySelector(`[data-cell="${it.id}:${shown[focusCol]?.id}"]`) as HTMLElement | null)?.focus();
		};
		const done = moveItem(qc, ctx.sid, it, { statusId: it.statusId, ...m });
		await refocus();
		const r = await done;
		// Keep the order the person chose: the list sorts by cached positions, and a rank answer may number
		// positions on another scale (the Worker sends -1, the mock renumbers the whole space).
		if (r) qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => old?.map((x) => (x.id === it.id ? { ...x, position: m.position } : x)));
		await refocus();
		if (r) toast(`${it.key} moved ${to < from ? 'up' : 'down'}`, 'success');
	}

	/* copy selected rows as text */
	async function copyRows() {
		const picked = rows.filter((r) => selected.has(r.id));
		try {
			await navigator.clipboard.writeText(rowsAsText(picked, shown, space, titles));
			toast(`Copied ${picked.length} ${picked.length === 1 ? 'row' : 'rows'}`, 'success');
		} catch {
			toast('Could not copy to the clipboard', 'error');
		}
	}

	/* inline create at the bottom of the table */
	let creating = $state(false);
	let newTitle = $state('');
	async function inlineCreate() {
		const title = newTitle.trim();
		if (!title || !ctx.sid) return;
		newTitle = '';
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid: ctx.sid },
				body: { repo: space.config.defaultRepo || space.repos[0]!.id, type: 'Task', title, fields: [], clientRequestId: newRequestId() }
			});
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, item));
			toast(`${item.key} created`, 'success');
		} catch (e) {
			toastError(e, 'Could not create the item');
			newTitle = title;
		}
	}

	/* drag a column header to reorder the columns */
	let dragCol = $state<number | null>(null);
	function dropCol(to: number) {
		if (dragCol == null) return;
		const ids = shown.map((c) => c.id);
		const next = moveColumn(ids, dragCol, to);
		dragCol = null;
		if (next === ids) return;
		cols = next;
		try {
			localStorage.setItem(storeKey, JSON.stringify(cols));
		} catch {
			/* not saved, still applied for this visit */
		}
	}

	const membersQ = createQuery(() => ({
		queryKey: qk.members(ctx.sid ?? ''),
		queryFn: () => api('GET /spaces/:sid/members', { params: { sid: ctx.sid! }, query: {} }),
		enabled: !!ctx.sid,
		staleTime: 300_000
	}));
	const members = $derived(membersQ.data?.users ?? []);
	const people = $derived([...new Map(all.flatMap((i) => i.assignees).map((a) => [a.login, a])).values()]);

	/* columns, saved per space */
	const storeKey = $derived(`boardapp.list.columns.${ctx.key}`);
	let cols = $state<ColumnId[]>(loadColumns(null));
	$effect(() => {
		let raw: string | null = null;
		try {
			raw = localStorage.getItem(storeKey);
		} catch {
			/* storage blocked: use the defaults */
		}
		cols = loadColumns(raw);
	});
	function toggleCol(id: ColumnId) {
		cols = toggleColumn(cols, id);
		try {
			localStorage.setItem(storeKey, JSON.stringify(cols));
		} catch {
			/* not saved, still applied for this visit */
		}
	}
	const shown = $derived(cols.filter((id) => id !== 'points' || featureOn(space.config, 'estimation')).map((id) => COLUMNS.find((c) => c.id === id)!).filter(Boolean));

	function setSort(col: ColumnId) {
		const sp = new URLSearchParams(page.url.search);
		const next = encodeSort(nextSort(sort, col));
		if (next) sp.set('sort', next);
		else sp.delete('sort');
		goto(`?${sp}`, { noScroll: true, keepFocus: true, replaceState: true });
	}

	/* selection */
	const selected = new SvelteSet<string>();
	let anchor: string | null = null;
	const allSelected = $derived(rows.length > 0 && rows.every((r) => selected.has(r.id)));
	function onCheck(it: Item, e: MouseEvent) {
		if (e.shiftKey && anchor) {
			const ids = rangeIds(rows.map((r) => r.id), anchor, it.id);
			const on = !selected.has(it.id);
			for (const id of ids) on ? selected.add(id) : selected.delete(id);
		} else if (selected.has(it.id)) selected.delete(it.id);
		else selected.add(it.id);
		anchor = it.id;
	}
	function toggleAll() {
		if (allSelected) selected.clear();
		else for (const r of rows) selected.add(r.id);
	}
	// Drop selected ids that the filter hides or that were deleted.
	$effect(() => {
		const ids = new Set(rows.map((r) => r.id));
		for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
	});

	/* side panel */
	const selectedN = $derived(page.url.searchParams.get('item'));
	const panelItem = $derived(selectedN ? all.find((i) => String(i.number) === selectedN) : undefined);
	function openItem(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		const sp = new URLSearchParams(page.url.search);
		sp.set('item', String(it.number));
		goto(`?${sp}`, { noScroll: true, keepFocus: true });
	}
	function closePanel() {
		const sp = new URLSearchParams(page.url.search);
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { noScroll: true, keepFocus: true });
	}

	/* inline edit */
	const EDITABLE: ColumnId[] = ['status', 'priority', 'assignee', 'points'];
	let editing = $state<{ id: string; col: ColumnId } | null>(null);
	let pointsDraft = $state('');
	function startEdit(it: Item, col: ColumnId) {
		if (!ctx.canWrite || !EDITABLE.includes(col)) return;
		editing = { id: it.id, col };
		if (col === 'points') pointsDraft = it.points == null ? '' : String(it.points);
		tick().then(() => (document.querySelector('[data-editor]') as HTMLElement | null)?.focus());
	}
	function stopEdit(refocus = true) {
		const e = editing;
		editing = null;
		if (refocus && e) tick().then(() => (document.querySelector(`[data-cell="${e.id}:${e.col}"]`) as HTMLElement | null)?.focus());
	}
	function save(it: Item, col: ColumnId, value: string) {
		if (!ctx.sid) return;
		const sid = ctx.sid;
		stopEdit();
		if (col === 'status' && value && value !== it.statusId) setField(qc, sid, it, { field: 'status', value });
		else if (col === 'priority' && (value || null) !== it.priorityId) setField(qc, sid, it, { field: 'priority', value: value || null });
		else if (col === 'assignee') {
			const logins = value ? [value] : [];
			if ((it.assignees[0]?.login ?? '') !== value || it.assignees.length > 1) patchItem(qc, sid, it, { assignees: logins }, { assignees: usersFor(logins, [...members, ...people]) });
		} else if (col === 'points') {
			const t = value.trim();
			const n = t === '' ? null : Number(t);
			if (n !== null && (!Number.isFinite(n) || n < 0)) return;
			if (n !== it.points) setField(qc, sid, it, { field: 'points', value: n });
		}
	}

	/* keyboard: arrows move between cells, Enter edits */
	function onCellKey(e: KeyboardEvent, r: number, c: number, it: Item, col: ColumnId) {
		if (editing) return;
		const go = (rr: number, cc: number) => {
			const el = document.querySelector(`[data-pos="${rr}:${cc}"]`) as HTMLElement | null;
			if (el) {
				e.preventDefault();
				el.focus();
			}
		};
		if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
			if (!rankable) return;
			e.preventDefault();
			rankTo(r, e.key === 'ArrowDown' ? r + 1 : r - 1, c);
			return;
		}
		if (e.key === 'ArrowDown') go(r + 1, c);
		else if (e.key === 'ArrowUp') go(r - 1, c);
		else if (e.key === 'ArrowRight') go(r, c + 1);
		else if (e.key === 'ArrowLeft') go(r, c - 1);
		else if (e.key === 'Enter' || e.key === 'F2') {
			if (EDITABLE.includes(col) && ctx.canWrite) {
				e.preventDefault();
				startEdit(it, col);
			} else if (col === 'key' || col === 'title') {
				e.preventDefault();
				const sp = new URLSearchParams(page.url.search);
				sp.set('item', String(it.number));
				goto(`?${sp}`, { noScroll: true, keepFocus: true });
			}
		} else if (e.key === ' ' && e.target === e.currentTarget) {
			e.preventDefault();
			selected.has(it.id) ? selected.delete(it.id) : selected.add(it.id);
			anchor = it.id;
		}
	}

	const visibleLabels = (it: Item) => displayLabels(it.labels);
	const ariaSort = (col: ColumnId) => (sort?.col === col ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && selected.size && !panelItem && !editing) selected.clear();
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head><title>List · {space.name} · boardapp</title></svelte:head>

<div class="flex min-h-0 min-w-0 flex-1 flex-col px-4 pt-3 pb-4 max-sm:px-2">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <span>{space.name}</span></nav>
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
		<h1 class="text-xl max-sm:basis-full">List</h1>
		<span class="ml-auto max-sm:hidden">{#if rankable}<span class="text-xs text-muted" data-testid="rank-hint">Drag rows or press Alt+Up/Down to rank</span>{/if}</span>
		{#if selected.size}<button class="btn btn-subtle btn-sm" onclick={copyRows}><Copy size={14} /> Copy {selected.size} {selected.size === 1 ? 'row' : 'rows'}</button>{/if}
		<label class="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={hideDone} onchange={(e) => setParam('done', e.currentTarget.checked ? 'hide' : null)} />Hide done</label>
		<label class="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={nest} onchange={(e) => setParam('nest', e.currentTarget.checked ? '1' : null)} />Children under parents</label>
		<select class="input h-8 w-auto" aria-label="Group rows by" value={groupBy} onchange={(e) => setParam('group', e.currentTarget.value === 'none' ? null : e.currentTarget.value)}>
			{#each GROUP_BYS as g (g.id)}<option value={g.id}>{g.id === 'none' ? g.label : `Group: ${g.label}`}</option>{/each}
		</select>
		<Menu label="Choose columns" align="right" triggerClass="btn btn-secondary btn-sm" width="w-52">
			{#snippet trigger()}<Columns3 size={14} /> Columns{/snippet}
			{#snippet children()}
				{#each COLUMNS.filter((c) => c.id !== 'points' || featureOn(space.config, 'estimation')) as c (c.id)}
					<label class="menu-item flex items-center gap-2 {c.required ? 'opacity-60' : ''}">
						<input type="checkbox" checked={cols.includes(c.id)} disabled={c.required} onchange={() => toggleCol(c.id)} />
						{c.label}
					</label>
				{/each}
			{/snippet}
		</Menu>
	</div>
	<FilterBar {space} items={all} shown={rows.length} showSprints />

	{#if ctx.itemsLoading}
		<div class="flex flex-col gap-1" aria-busy="true">{#each [1, 2, 3, 4, 5, 6] as i (i)}<div class="skeleton h-9"></div>{/each}</div>
	{:else if ctx.itemsError}
		<div class="rounded-md border border-line p-6">
			<p class="mb-3">We could not load the items. {(ctx.itemsError as Error).message}</p>
			<button class="btn btn-secondary" onclick={() => ctx.refetchItems()}>Try again</button>
		</div>
	{:else if all.length === 0}
		<div class="rounded-md border border-line p-8 text-center">
			<h2 class="mb-1 text-lg">No items to list</h2>
			<p class="mb-4 text-muted">Items from this space's repositories show up here.</p>
			{#if ctx.canWrite}<button class="btn btn-primary" onclick={() => openCreate()}><Plus size={14} /> Create item</button>{/if}
		</div>
	{:else}
		<div class="min-h-0 min-w-0 flex-1 overflow-auto rounded-md border border-line bg-raised">
			<table class="w-full border-collapse text-sm" role="grid" aria-label="Work items" aria-rowcount={rows.length + 1}>
				<thead>
					<tr class="h-9">
						<th class="sticky top-0 z-[2] w-9 border-b border-line bg-surface px-2 text-left">
							<input type="checkbox" aria-label="Select all shown items" checked={allSelected} indeterminate={selected.size > 0 && !allSelected} onchange={toggleAll} />
						</th>
						{#each shown as c, hi (c.id)}
							<th
								class="sticky top-0 z-[2] border-b border-line bg-surface px-2 text-left text-xs font-semibold whitespace-nowrap text-muted {c.id === 'key' ? 'left-9 z-[3]' : ''} {dragCol != null && dragCol !== hi ? 'outline-dashed outline-1 outline-line' : ''}"
								aria-sort={ariaSort(c.id)}
								scope="col"
								draggable="true"
								data-col={c.id}
								ondragstart={(e) => { dragCol = hi; e.dataTransfer?.setData('text/plain', c.id); }}
								ondragover={(e) => e.preventDefault()}
								ondrop={(e) => { e.preventDefault(); dropCol(hi); }}
								ondragend={() => (dragCol = null)}
							>
								<button class="flex items-center gap-1 rounded-xs hover:text-fg" onclick={() => setSort(c.id)}>
									{c.label}
									{#if sort?.col === c.id}{#if sort.dir === 'asc'}<ArrowUp size={12} />{:else}<ArrowDown size={12} />{/if}{/if}
								</button>
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each display as g (g.key)}
					{#if groupBy !== 'none'}
						<tr class="h-8 bg-sunken"><th colspan={shown.length + 1} scope="rowgroup" class="px-2 text-left text-xs font-semibold text-muted">{g.name} <span class="font-normal">({g.items.length})</span></th></tr>
					{/if}
					{#each g.list as row, gi (row.item.id)}
						{@const it = row.item}
						{@const r = g.offset + gi}
						{@const sel = selected.has(it.id)}
						<tr
							class="h-10 border-b border-line last:border-b-0 {rankable ? 'cursor-grab' : ''} {dropRow === r && dragRow !== r ? (dragRow != null && dragRow < r ? 'drop-below' : 'drop-above') : ''} {sel ? 'bg-selected' : panelItem?.id === it.id ? 'bg-hover' : isFlagged(it) ? 'bg-flagged-bg' : 'hover:bg-hover'} {ctx.flashes.get(it.id) ? 'live-flash' : ''}"
							aria-selected={sel}
							data-testid="list-row"
							data-key={it.key}
							draggable={rankable}
							ondragstart={(e) => {
								if (!rankable) return;
								dragRow = r;
								e.dataTransfer?.setData('text/plain', it.key);
							}}
							ondragover={(e) => {
								if (dragRow == null) return;
								e.preventDefault();
								dropRow = r;
							}}
							ondrop={(e) => {
								if (dragRow == null) return;
								e.preventDefault();
								const from = dragRow;
								dragRow = dropRow = null;
								rankTo(from, r);
							}}
							ondragend={() => (dragRow = dropRow = null)}
							title={ctx.flashes.get(it.id) ? `Updated by ${ctx.flashes.get(it.id)}` : undefined}
						>
							<td class="px-2">
								<input type="checkbox" aria-label={`Select ${it.key}`} checked={sel} onclick={(e) => onCheck(it, e)} />
							</td>
							{#each shown as c, ci (c.id)}
								{@const isEditing = editing?.id === it.id && editing.col === c.id}
								<td
									class="px-2 whitespace-nowrap outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-focus {c.id === 'key' ? 'sticky left-9 z-[1] ' + (sel ? 'bg-selected' : 'bg-raised') : ''} {c.id === 'title' ? 'max-w-[28rem] min-w-48' : ''} {EDITABLE.includes(c.id) && ctx.canWrite ? 'cursor-pointer' : ''}"
									tabindex={r === 0 && ci === 0 ? 0 : -1}
									data-pos={`${r}:${ci}`}
									data-cell={`${it.id}:${c.id}`}
									onkeydown={(e) => onCellKey(e, r, ci, it, c.id)}
									ondblclick={() => startEdit(it, c.id)}
								>
									{#if c.id === 'key'}
										<a href={`/s/${ctx.key}/item/${it.number}`} tabindex="-1" class="font-mono text-xs text-link hover:underline {it.state === 'CLOSED' ? 'line-through' : ''}" onclick={(e) => openItem(it, e)}>{it.key}</a>
									{:else if c.id === 'type'}
										<span class="flex items-center gap-1"><TypeIcon type={it.type} /><span class="max-md:hidden">{it.type ?? ''}</span></span>
									{:else if c.id === 'title'}
										<span class="flex min-w-0 items-center gap-1" style:padding-left={row.depth ? `${row.depth * 20}px` : undefined} data-depth={row.depth}>
											{#if isFlagged(it)}<Flag size={12} class="shrink-0 fill-current text-flagged-icon" aria-label="Flagged" />{/if}
											<a href={`/s/${ctx.key}/item/${it.number}`} tabindex="-1" class="truncate hover:underline" onclick={(e) => openItem(it, e)}>{it.title}</a>
										</span>
									{:else if c.id === 'status'}
										{#if isEditing}
											<select data-editor class="input h-7 py-0" aria-label={`Status of ${it.key}`} value={it.statusId ?? ''} onchange={(e) => save(it, 'status', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
											</select>
										{:else}
											<button class="rounded-xs" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change status of ${it.key}`} onclick={() => startEdit(it, 'status')}>
												<StatusLozenge status={space.statuses.find((s) => s.id === it.statusId)} />
											</button>
										{/if}
									{:else if c.id === 'priority'}
										{#if isEditing}
											<select data-editor class="input h-7 py-0" aria-label={`Priority of ${it.key}`} value={it.priorityId ?? ''} onchange={(e) => save(it, 'priority', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												<option value="">None</option>
												{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
											</select>
										{:else}
											{@const p = space.priorities.find((x) => x.id === it.priorityId)}
											<button class="flex items-center gap-1 rounded-xs" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change priority of ${it.key}`} onclick={() => startEdit(it, 'priority')}>
												<PriorityIcon priority={p} all={space.priorities} /><span class="max-md:hidden">{p?.name ?? ''}</span>
											</button>
										{/if}
									{:else if c.id === 'assignee'}
										{#if isEditing}
											<select data-editor class="input h-7 py-0" aria-label={`Assignee of ${it.key}`} value={it.assignees[0]?.login ?? ''} onchange={(e) => save(it, 'assignee', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												<option value="">Unassigned</option>
												{#each [...new Map([...members.filter((m) => m.assignable !== false), ...people].map((u) => [u.login, u])).values()] as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
											</select>
										{:else}
											<button class="flex items-center gap-1.5 rounded-xs" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change assignee of ${it.key}`} onclick={() => startEdit(it, 'assignee')}>
												{#if it.assignees[0]}<Avatar user={it.assignees[0]} size={20} /><span class="max-md:hidden">{it.assignees[0].name ?? it.assignees[0].login}</span>{#if it.assignees.length > 1}<span class="text-xs text-muted">+{it.assignees.length - 1}</span>{/if}{:else}<span class="text-muted">Unassigned</span>{/if}
											</button>
										{/if}
									{:else if c.id === 'points'}
										{#if isEditing}
											<input
												data-editor
												class="input h-7 w-16 py-0"
												type="number"
												min="0"
												step="any"
												inputmode="decimal"
												aria-label={`Points for ${it.key}`}
												bind:value={pointsDraft}
												onkeydown={(e) => {
													if (e.key === 'Enter') save(it, 'points', String(pointsDraft ?? ''));
													else if (e.key === 'Escape') (e.stopPropagation(), stopEdit());
												}}
												onblur={() => stopEdit(false)}
											/>
										{:else}
											<button class="min-w-8 rounded-xs text-left tabular-nums" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change points for ${it.key}`} onclick={() => startEdit(it, 'points')}>{it.points ?? ''}{#if it.points == null && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'sprint'}
										{space.sprints.find((s) => s.id === it.sprintId)?.title ?? ''}
									{:else if c.id === 'labels'}
										<span class="flex gap-1">{#each visibleLabels(it).slice(0, 3) as l (l.name)}<LabelChip label={l} />{/each}{#if visibleLabels(it).length > 3}<span class="text-xs text-muted">+{visibleLabels(it).length - 3}</span>{/if}</span>
									{:else if c.id === 'due'}
										<span class={it.dueDate && it.state === 'OPEN' && it.dueDate < new Date().toISOString().slice(0, 10) ? 'text-danger-text' : ''}>{fmtDate(it.dueDate)}</span>
									{:else if c.id === 'updated'}
										<span class="text-muted" title={new Date(it.updatedAt).toLocaleString()}>{timeAgo(it.updatedAt)}</span>
									{:else if c.id === 'parent'}
										<span class="block max-w-48 truncate">{it.parentId ? (titles.get(it.parentId) ?? '') : ''}</span>
									{:else if c.id === 'fixVersion'}
										{it.milestone ?? ''}
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
					{/each}
					{#if rows.length === 0}
						<tr><td colspan={shown.length + 1} class="p-8 text-center text-muted">No items match these filters.</td></tr>
					{/if}
				</tbody>
				{#if ctx.canWrite}
					<tfoot>
						<tr>
							<td colspan={shown.length + 1} class="px-2 py-1">
								{#if creating}
									<form onsubmit={(e) => { e.preventDefault(); inlineCreate(); }}>
										<!-- svelte-ignore a11y_autofocus -->
										<input class="input" placeholder="What needs doing? Press Enter to add" aria-label="New item title" bind:value={newTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (creating = false)} onblur={() => !newTitle && (creating = false)} />
									</form>
								{:else}
									<button class="btn btn-subtle btn-sm text-muted" aria-label="Create an item in the list" onclick={() => { creating = true; newTitle = ''; }}><Plus size={14} /> Create</button>
								{/if}
							</td>
						</tr>
					</tfoot>
				{/if}
			</table>
		</div>
	{/if}
</div>

{#if ctx.sid}
	<BulkBar sid={ctx.sid} {space} {selected} {people} items={all} canDelete={ctx.isAdmin} />
{/if}

{#if panelItem && ctx.sid}
	<ItemPanel sid={ctx.sid} item={panelItem} onclose={closePanel} />
{/if}

<style>
	/* where a dragged row will land */
	:global(tr.drop-above) {
		box-shadow: inset 0 2px 0 var(--ba-focus);
	}
	:global(tr.drop-below) {
		box-shadow: inset 0 -2px 0 var(--ba-focus);
	}
</style>
