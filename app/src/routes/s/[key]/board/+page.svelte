<!-- S05: board. Columns from the board config, drag and drop, WIP limits, active sprint, filters. -->
<script lang="ts">
	import type { Item } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { tick } from 'svelte';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { activeSprint, afterItemIdFor, compileMiniQuery, fmtDate, groupByColumn, resolveDropStatus, sprintEnd, todayIso, wipState } from '$lib/board';
	import { groupLanes, laneModeFor, laneModes, loadCollapsed, saveCollapsed, type LaneMode } from '$lib/board/swimlanes';
	import Avatar from '$lib/ui/Avatar.svelte';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import { decodeFilter } from '$lib/filterUrl';
	import { applyFilter } from '$lib/filters/apply';
	import FilterBar from '$lib/filters/FilterBar.svelte';
	import Card from '$lib/board/Card.svelte';
	import ItemPanel from '$lib/item/ItemPanel.svelte';
	import { stepItem } from '$lib/item/jk';
	import CompleteSprintDialog from '$lib/sprint/CompleteSprintDialog.svelte';
	import StatusLozenge from '$lib/ui/StatusLozenge.svelte';
	import { moveItem, positionBetween, setField } from '$lib/item/actions';
	import { newRequestId, qk, replaceItem } from '$lib/queries';
	import { getSpaceCtx, ui } from '$lib/ui.svelte';
	import { toastError } from '$lib/toast.svelte';
	import { ArrowDownToLine, ChevronDown, ChevronRight, Clock, Plus, TriangleAlert } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const board = $derived(space.config.boards[0]!);
	const columns = $derived(board.columns);
	const sprint = $derived(activeSprint(space));
	const scrum = $derived(board.type === 'scrum');
	const me = $derived(ui.me?.user.login);
	const filter = $derived(decodeFilter(page.url.searchParams));

	// Board scope: no epics; scrum boards show the active sprint only.
	const scope = $derived((ctx.items ?? []).filter((i) => i.type !== 'Epic' && (!scrum || (sprint && i.sprintId === sprint.id))));
	const visible = $derived(applyFilter(scope, filter, space, me));
	const counts = $derived(groupByColumn(scope, columns).map((c) => c.length));

	// Swimlanes: the URL's `lanes=` overrides the board config for this view.
	const modes = $derived(laneModes(board));
	const laneMode = $derived(laneModeFor(board, page.url.searchParams.get('lanes')));
	const laneQueries = $derived(
		(board.swimlanes.queries ?? []).map((q) => ({ name: q.name, match: compileMiniQuery(q.query, space, me, ctx.items ?? []) }))
	);
	const lanes = $derived(groupLanes(visible, laneMode, { allItems: ctx.items ?? [], queries: laneQueries }));
	const modeLabel: Record<LaneMode, string> = { none: 'Nothing', assignee: 'Assignee', epic: 'Epic', query: 'Saved queries' };
	function setLaneMode(m: string) {
		const sp = new URLSearchParams(page.url.search);
		const cfg = laneModeFor(board, null);
		if (m === cfg) sp.delete('lanes');
		else sp.set('lanes', m);
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { noScroll: true, keepFocus: true, replaceState: true });
	}
	const boardKey = $derived(`${ctx.key}:${board.id}`);
	let collapsed = $state.raw<Set<string>>(new Set());
	$effect(() => {
		collapsed = loadCollapsed(boardKey);
	});
	function toggleLane(id: string) {
		const next = new Set(collapsed);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		collapsed = next;
		saveCollapsed(boardKey, next);
	}

	type DItem = Item & { isDndShadowItem?: boolean };
	/** Cards per lane, then per column. Without swimlanes there is one lane. */
	let cols = $state.raw<DItem[][][]>([]);
	let dragging = $state(false);
	let zones = $state.raw<Record<string, DItem[]>>({});
	$effect(() => {
		const next = lanes.map((l) => groupByColumn(l.items, columns));
		if (!dragging) cols = next;
	});
	// svelte-dnd-action wires its listeners on the zone's children when its options change, which runs
	// before Svelte renders new cards. Re-run it once the DOM has caught up.
	let rendered = $state(0);
	$effect(() => {
		void cols;
		void zones;
		tick().then(() => rendered++);
	});

	const selectedN = $derived(page.url.searchParams.get('item'));
	const selected = $derived(selectedN ? (ctx.items ?? []).find((i) => String(i.number) === selectedN || i.key === selectedN) : undefined);

	function hrefFor(it: Item) {
		return `/s/${ctx.key}/item/${it.number}`;
	}
	function open(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		const sp = new URLSearchParams(page.url.search);
		sp.set('item', String(it.number));
		goto(`?${sp}`, { noScroll: true, keepFocus: true });
	}
	function openN(it: Item) {
		const sp = new URLSearchParams(page.url.search);
		sp.set('item', String(it.number));
		goto(`?${sp}`, { noScroll: true, keepFocus: true });
	}
	/** j and k walk the cards column by column, top to bottom, the order they read on screen. */
	function onKey(e: KeyboardEvent) {
		const order: Item[] = [];
		for (let ci = 0; ci < columns.length; ci++) for (const lane of cols) for (const x of lane[ci] ?? []) if (!x.isDndShadowItem) order.push(x);
		const it = stepItem(e, order, selected);
		if (it) openN(it);
	}
	function closePanel() {
		const sp = new URLSearchParams(page.url.search);
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { noScroll: true, keepFocus: true });
	}

	const setCell = (li: number, ci: number, list: DItem[]) => cols.map((lane, l) => (l === li ? lane.map((c, i) => (i === ci ? list : c)) : lane));
	function consider(li: number, ci: number, e: CustomEvent<DndEvent<DItem>>) {
		dragging = true;
		cols = setCell(li, ci, e.detail.items);
	}
	function finalize(li: number, ci: number, e: CustomEvent<DndEvent<DItem>>) {
		const list = e.detail.items;
		cols = setCell(li, ci, list);
		const id = e.detail.info.id;
		setTimeout(() => (dragging = false), 0);
		if (!list.some((x) => x.id === id)) return; // the source column
		const item = (ctx.items ?? []).find((x) => x.id === id);
		if (!item || !ctx.sid) return;
		const statusId = resolveDropStatus(columns[ci]!, item.statusId);
		const after = afterItemIdFor(list, id);
		const idx = list.findIndex((x) => x.id === id);
		const position = positionBetween(list[idx - 1], list[idx + 1]);
		const before = groupByColumn(lanes[li]?.items ?? [], columns)[ci] ?? [];
		const wasAfter = before.some((x) => x.id === id) ? afterItemIdFor(before, id) : undefined;
		if (statusId === item.statusId && wasAfter === after) return;
		moveItem(qc, ctx.sid, item, { statusId, afterItemId: after, position });
	}
	function zoneConsider(st: string, e: CustomEvent<DndEvent<DItem>>) {
		dragging = true;
		zones = { ...zones, [st]: e.detail.items };
	}
	function zoneFinalize(st: string, e: CustomEvent<DndEvent<DItem>>) {
		const id = e.detail.info.id;
		const dropped = e.detail.items.some((x) => x.id === id);
		zones = { ...zones, [st]: [] };
		setTimeout(() => (dragging = false), 0);
		const item = (ctx.items ?? []).find((x) => x.id === id);
		if (dropped && item && ctx.sid && item.statusId !== st) setField(qc, ctx.sid, item, { field: 'status', value: st });
	}

	// Inline create at the bottom of a column.
	let creatingIn = $state<number | null>(null);
	let newTitle = $state('');
	async function inlineCreate(ci: number) {
		const title = newTitle.trim();
		if (!title || !ctx.sid) return;
		newTitle = '';
		try {
			const status = columns[ci]!.statuses[0];
			const item = await api('POST /spaces/:sid/items', {
				params: { sid: ctx.sid },
				body: {
					repo: space.config.defaultRepo || space.repos[0]!.id,
					type: 'Task',
					title,
					fields: [...(status ? [{ field: 'status' as const, value: status }] : []), ...(scrum && sprint ? [{ field: 'sprint' as const, value: sprint.id }] : [])],
					clientRequestId: newRequestId()
				}
			});
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, item));
		} catch (e) {
			toastError(e, 'Could not create the item');
			newTitle = title;
		}
	}

	let completeOpen = $state(false);
	const daysLeft = $derived(sprint ? Math.ceil((Date.parse(sprintEnd(sprint)) - Date.parse(todayIso())) / 86400_000) : 0);
</script>

<svelte:window onkeydown={onKey} />
<svelte:head><title>{board.name} · boardapp</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col px-4 pt-3 max-sm:px-2">
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div class="min-w-0">
			<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <span>{space.name}</span></nav>
			<h1 class="truncate text-xl">{scrum ? (sprint?.title ?? board.name) : board.name}</h1>
			{#if sprint?.goal}<p class="text-sm text-muted">Goal: {sprint.goal}</p>{/if}
		</div>
		{#if scrum && sprint}
			<div class="flex items-center gap-3">
				<span class="flex items-center gap-1 text-sm text-muted" title={`${fmtDate(sprint.startDate)} to ${fmtDate(sprintEnd(sprint))}`}>
					<Clock size={14} />{daysLeft >= 0 ? `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} remaining` : `${-daysLeft} days over`}
				</span>
				{#if ctx.canWrite}<button class="btn btn-primary" onclick={() => (completeOpen = true)}>Complete sprint</button>{/if}
			</div>
		{/if}
	</div>

	<div class="flex flex-wrap items-start gap-2">
		<div class="min-w-0 flex-1"><FilterBar {space} items={scope} shown={visible.length} /></div>
		<label class="mt-1 flex shrink-0 items-center gap-2 text-sm text-muted">
			Lanes
			<select class="input h-8 w-auto py-0 text-sm" aria-label="Group cards into lanes by" value={laneMode} onchange={(e) => setLaneMode(e.currentTarget.value)}>
				{#each modes as m (m)}<option value={m}>{modeLabel[m]}</option>{/each}
			</select>
		</label>
	</div>

	{#if ctx.itemsLoading}
		<div class="flex gap-2" aria-busy="true">
			{#each columns as c (c.name)}<div class="w-column flex flex-col gap-2 rounded-md bg-sunken p-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-16 bg-hover"></div>{/each}</div>{/each}
		</div>
	{:else if ctx.itemsError}
		<div class="rounded-md border border-line p-6">
			<p class="mb-3">We could not load the work items. {(ctx.itemsError as Error).message}</p>
			<button class="btn btn-secondary" onclick={() => ctx.refetchItems()}>Try again</button>
		</div>
	{:else if scrum && !sprint}
		<div class="mx-auto mt-10 flex max-w-md flex-col items-center text-center">
			<h2 class="mb-2 text-lg">No sprint is running</h2>
			<p class="mb-4 text-muted">Plan a sprint in the backlog and start it. Its work shows up here.</p>
			<a class="btn btn-primary" href={`/s/${ctx.key}/backlog`}>Go to the backlog</a>
		</div>
	{:else if columns.length === 0}
		<div class="mx-auto mt-10 flex max-w-md flex-col items-center text-center">
			<h2 class="mb-2 text-lg">This board has no columns</h2>
			<p class="mb-4 text-muted">Add columns and map statuses to them in the board settings.</p>
			<a class="btn btn-primary" href={`/s/${ctx.key}/settings/board`}>Open board settings</a>
		</div>
	{:else if laneMode !== 'none'}
		<!-- relative: the sr-only counts (position: absolute) must be clipped by the scroller, not widen the page (BUG-05). -->
		<div class="relative min-h-0 flex-1 overflow-auto pb-3">
			<div class="inline-flex min-w-full flex-col gap-1">
				<div class="z-sticky sticky top-0 flex gap-2 bg-canvas pb-1">
					{#each columns as col, ci (col.name)}
						{@const wip = wipState(counts[ci] ?? 0, col)}
						<div class="w-column flex h-9 shrink-0 items-center gap-2 rounded-md px-3 {wip === 'over' ? 'bg-wip-over-bg text-wip-over-text' : wip === 'under' ? 'bg-wip-under-bg text-wip-under-text' : 'bg-sunken text-muted'}">
							<h2 class="truncate text-xs font-semibold tracking-wide uppercase">{col.name}<span class="sr-only">, {counts[ci]} items</span></h2>
							<span class="text-xs tabular-nums" aria-hidden="true">{counts[ci]}</span>
							{#if wip === 'over'}<span class="ml-auto flex items-center gap-1 text-xs"><TriangleAlert size={12} />max {col.max}</span>{/if}
						</div>
					{/each}
				</div>
				{#each lanes as lane, li (lane.id)}
					{@const shut = collapsed.has(lane.id)}
					<section aria-labelledby={`lane-${li}`} class="border-b border-line pb-2">
						<h3 id={`lane-${li}`} class="sticky left-0 inline-flex max-w-[calc(100vw-48px)]">
							<button class="flex h-9 items-center gap-2 rounded-sm px-1 text-sm font-semibold hover:bg-hover" aria-expanded={!shut} onclick={() => toggleLane(lane.id)}>
								{#if shut}<ChevronRight size={16} />{:else}<ChevronDown size={16} />{/if}
								{#if laneMode === 'assignee'}<Avatar user={lane.user} size={20} />{/if}
								{#if laneMode === 'epic' && lane.epicKey}<TypeIcon type="Epic" /><span class="font-mono text-xs text-muted">{lane.epicKey}</span>{/if}
								<span class="truncate">{lane.name}</span>
								<span class="text-xs font-normal text-muted">{lane.items.length} {lane.items.length === 1 ? 'item' : 'items'}</span>
							</button>
						</h3>
						{#if !shut}
							<div class="flex gap-2">
								{#each columns as col, ci (col.name)}
									<div
										class="w-column flex min-h-16 shrink-0 flex-col gap-1.5 rounded-md bg-sunken p-2"
										aria-label={`${lane.name}, ${col.name}`}
										role="list"
										use:dndzone={{ items: cols[li]?.[ci] ?? [], type: 'card', flipDurationMs: rendered >= 0 ? 150 : 0, dragDisabled: !ctx.canWrite, dropTargetClasses: ['col-over'], dropTargetStyle: {} }}
										onconsider={(e) => consider(li, ci, e)}
										onfinalize={(e) => finalize(li, ci, e)}
									>
										{#each cols[li]?.[ci] ?? [] as it (it.id)}
											<div role="listitem">
												{#if it.isDndShadowItem}
													<div class="min-h-16 rounded-sm border border-dashed border-line-strong bg-selected opacity-50"></div>
												{:else}
													<Card item={it} {space} href={hrefFor(it)} flashBy={ctx.flashes.get(it.id)} selected={selected?.id === it.id} onopen={(e) => open(it, e)} />
												{/if}
											</div>
										{/each}
									</div>
								{/each}
							</div>
						{/if}
					</section>
				{:else}
					<p class="p-6 text-muted">No cards match the filters.</p>
				{/each}
			</div>
		</div>
	{:else}
		<!-- relative: the sr-only counts (position: absolute) must be clipped by the scroller, not widen the page (BUG-05). -->
		<div class="relative flex min-h-0 flex-1 gap-2 overflow-x-auto pb-3">
			{#each columns as col, ci (col.name)}
				{@const wip = wipState(counts[ci] ?? 0, col)}
				<section class="group/col w-column flex min-h-0 flex-col rounded-md bg-sunken" aria-labelledby={`col-${ci}`}>
					<header
						class="z-column-header flex h-10 shrink-0 items-center gap-2 rounded-t-md px-3 {wip === 'over' ? 'bg-wip-over-bg text-wip-over-text' : wip === 'under' ? 'bg-wip-under-bg text-wip-under-text' : 'text-muted'}"
					>
						<h2 id={`col-${ci}`} class="truncate text-xs font-semibold tracking-wide uppercase">
							{col.name}
							<span class="sr-only">, {counts[ci]} items{wip === 'over' ? `, over the limit of ${col.max}` : wip === 'under' ? `, under the minimum of ${col.min}` : ''}</span>
						</h2>
						<span class="text-xs tabular-nums" aria-hidden="true">{counts[ci]}</span>
						<span class="ml-auto flex items-center gap-1 text-xs" aria-hidden="true">
							{#if wip === 'over'}<TriangleAlert size={12} />{counts[ci]} of max {col.max}
							{:else if wip === 'under'}<ArrowDownToLine size={12} />{counts[ci]} of min {col.min}
							{:else if col.min != null || col.max != null}{[col.min != null ? `min ${col.min}` : '', col.max != null ? `max ${col.max}` : ''].filter(Boolean).join(' · ')}{/if}
						</span>
					</header>

					{#if dragging && col.statuses.length > 1}
						<div class="flex flex-col gap-1 px-2 pb-1">
							{#each col.statuses as st (st)}
								<div
									class="zone flex min-h-14 flex-col items-center justify-center rounded-sm border border-dashed border-line p-1"
									use:dndzone={{ items: zones[st] ?? [], type: 'card', flipDurationMs: rendered >= 0 ? 0 : 1, dropTargetClasses: ['zone-over'], dropTargetStyle: {} }}
									onconsider={(e) => zoneConsider(st, e)}
									onfinalize={(e) => zoneFinalize(st, e)}
								>
									{#each zones[st] ?? [] as z (z.id)}<div class="hidden">{z.key}</div>{/each}
									<StatusLozenge status={space.statuses.find((s) => s.id === st)} />
								</div>
							{/each}
						</div>
					{/if}

					<div
						class="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2"
						use:dndzone={{ items: cols[0]?.[ci] ?? [], type: 'card', flipDurationMs: rendered >= 0 ? 150 : 0, dragDisabled: !ctx.canWrite, dropTargetClasses: ['col-over'], dropTargetStyle: {} }}
						onconsider={(e) => consider(0, ci, e)}
						onfinalize={(e) => finalize(0, ci, e)}
					>
						{#each cols[0]?.[ci] ?? [] as it (it.id)}
							<div>
								{#if it.isDndShadowItem}
									<div class="min-h-16 rounded-sm border border-dashed border-line-strong bg-selected opacity-50"></div>
								{:else}
									<Card item={it} {space} href={hrefFor(it)} flashBy={ctx.flashes.get(it.id)} selected={selected?.id === it.id} onopen={(e) => open(it, e)} />
								{/if}
							</div>
						{/each}
					</div>
					{#if (cols[0]?.[ci] ?? []).length === 0 && !dragging}
						<p class="-mt-14 mb-2 mx-2 flex h-12 items-center justify-center rounded-sm border border-dashed border-line text-sm text-muted pointer-events-none">Drop work here</p>
					{/if}

					{#if ctx.canWrite}
						<div class="px-2 pb-2">
							{#if creatingIn === ci}
								<form onsubmit={(e) => { e.preventDefault(); inlineCreate(ci); }}>
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="input"
										placeholder="What needs doing?"
										aria-label={`New item in ${col.name}`}
										bind:value={newTitle}
										autofocus
										onkeydown={(e) => e.key === 'Escape' && (creatingIn = null)}
										onblur={() => !newTitle && (creatingIn = null)}
									/>
								</form>
							{:else}
								<button class="btn btn-subtle btn-sm w-full justify-start text-muted {ci === 0 ? '' : 'opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100'}" onclick={() => { creatingIn = ci; newTitle = ''; }}><Plus size={14} /> Create</button>
							{/if}
						</div>
					{/if}
				</section>
			{/each}
		</div>
	{/if}
</div>

{#if selected && ctx.sid}
	<ItemPanel sid={ctx.sid} item={selected} onclose={closePanel} />
{:else if selectedN && !ctx.itemsLoading}
	<ItemPanel sid={ctx.sid ?? ''} item={undefined} onclose={closePanel} />
{/if}

{#if sprint && ctx.sid}
	<CompleteSprintDialog bind:open={completeOpen} sid={ctx.sid} {space} {sprint} items={ctx.items ?? []} />
{/if}

<style>
	:global(.col-over) {
		outline: 2px dashed var(--ba-drop-border);
		outline-offset: -2px;
		background: var(--ba-drop-bg);
		border-radius: var(--ba-radius-md);
	}
	:global(.zone-over) {
		outline: 2px dashed var(--ba-drop-border);
		background: var(--ba-drop-bg);
	}
</style>
