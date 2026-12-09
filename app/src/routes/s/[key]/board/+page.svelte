<!-- S05: board. Columns from the board config, drag and drop, WIP limits, active sprint, filters. -->
<script lang="ts">
	import { featureOn } from '$lib/settings/tabs';
	import type { Item } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { DRAG_MS, PIN_MS, addPin, applyPins, dragTargets, columnAllowed, hitContainer, prefersReducedMotion, trackPointer, zoneIndexAt, zonesFor, type Pin } from '$lib/board/drag';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { afterItemIdFor, compileMiniQuery, fmtDate, groupByColumn, resolveDropStatus, sprintEnd, todayIso, wipState } from '$lib/board';
	import { hideDoneDays, kanbanSplit, pickSprint, splitOldDone } from '$lib/board/kanban';
	import { cardColor, cardExtras } from '$lib/board/cards';
	import { focusEstimate, stepList, viewKey, type ViewKey } from '$lib/board/keys';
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
	import { moveItem, positionBetween } from '$lib/item/actions';
	import { newRequestId, qk, replaceItem } from '$lib/queries';
	import { getSpaceCtx, ui } from '$lib/ui.svelte';
	import { toastError } from '$lib/toast.svelte';
	import Menu from '$lib/ui/Menu.svelte';
	import ContextMenu, { type CtxItem } from '$lib/board/ContextMenu.svelte';
	import { sendToOps } from '$lib/backlog/bulk';
	import { runBatch } from '$lib/batch';
	import { toast } from '$lib/toast.svelte';
	import { sprintDaysLeft } from '$lib/sprint/daysLeft';
	import { cacheFor, daysInColumn, loadDays, type CacheEntry } from '$lib/board/daysInColumn';
	// Installs the history route on the mock (the days-in-column dots read it).
	import '$lib/reports/history';
	import { ArrowDownToLine, Check, Rows3, ChevronDown, ChevronRight, Clock, Plus, TriangleAlert } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const board = $derived(space.config.boards[0]!);
	// Kanban backlog (inventory 15): the first column moves to the backlog page.
	const split = $derived(kanbanSplit(board));
	const columns = $derived(split.boardColumns);
	const scrum = $derived(board.type === 'scrum');
	// Parallel sprints (inventory 58): several active sprints, the URL's `sprint=` picks one.
	const sprintPick = $derived(pickSprint(space.sprints, scrum && !!board.parallelSprints, page.url.searchParams.get('sprint')));
	const sprint = $derived(sprintPick.current);
	function pickSprintId(id: string) {
		const sp = new URLSearchParams(page.url.search);
		sp.set('sprint', id);
		goto(`?${sp}`, { noScroll: true, keepFocus: true, replaceState: true });
	}
	const me = $derived(ui.me?.user.login);
	const filter = $derived(decodeFilter(page.url.searchParams));

	// Board scope: no epics; scrum boards show the active sprint only.
	// Board query (inventory 48): the board only shows items matching the query from the board settings.
	const boardMatch = $derived(board.filter.trim() ? compileMiniQuery(board.filter, space, me, ctx.items ?? []) : null);
	const fullScope = $derived(
		(ctx.items ?? []).filter((i) => i.type !== 'Epic' && (!scrum || (sprint && i.sprintId === sprint.id)) && (!boardMatch || boardMatch(i)))
	);
	// Card layout and colours (inventory 44).
	const colorQueries = $derived((board.card.colors ?? []).map((c) => ({ color: c.color, match: compileMiniQuery(c.query, space, me, ctx.items ?? []) })));
	// Custom fields (Item.custom) can be card fields too; only fetched when the layout names one.
	const wantsCustom = $derived(board.card.fields.some((f) => f.startsWith('custom:')));
	const customFieldsQ = createQuery(() => ({ queryKey: ['custom-fields', ctx.sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid: ctx.sid! } }), enabled: !!ctx.sid && wantsCustom, staleTime: 300_000 }));
	const extrasOf = (it: Item) => cardExtras(it, board.card.fields, space, customFieldsQ.data?.fields ?? []);
	const stripeOf = (it: Item) => cardColor(it, board.card, space, colorQueries);
	// Collapsed columns (inventory 47), saved per board in this browser.
	let shutCols = $state.raw<Set<string>>(new Set());
	$effect(() => {
		shutCols = loadCollapsed(`${boardKey}:cols`);
	});
	function toggleCol(name: string) {
		const next = new Set(shutCols);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		shutCols = next;
		saveCollapsed(`${boardKey}:cols`, next);
	}
	function setAllLanes(shut: boolean) {
		collapsed = shut ? new Set(lanes.map((l) => l.id)) : new Set();
		saveCollapsed(boardKey, collapsed);
	}
	// Kanban: done items closed more than N days ago are hidden until "Show older" (inventory 16).
	let showOlder = $state(false);
	const doneSplit = $derived(splitOldDone(fullScope, space.statuses, showOlder ? 0 : hideDoneDays(board)));
	const scope = $derived(doneSplit.shown);
	const visible = $derived(applyFilter(scope, filter, space, me));
	const counts = $derived(groupByColumn(scope, columns).map((c) => c.length));
	// Story point totals per column, over the same scope as the counts (null when no card in the column has points).
	const points = $derived(
		groupByColumn(scope, columns).map((c) => (featureOn(space.config, 'estimation') && c.some((i) => i.points != null) ? c.reduce((n, i) => n + (i.points ?? 0), 0) : null))
	);

	// Swimlanes: the URL's `lanes=` overrides the board config for this view.
	const modes = $derived(laneModes(board));
	const laneMode = $derived(laneModeFor(board, page.url.searchParams.get('lanes')));
	const laneQueries = $derived(
		(board.swimlanes.queries ?? []).map((q) => ({ name: q.name, match: compileMiniQuery(q.query, space, me, ctx.items ?? []) }))
	);
	const lanes = $derived(groupLanes(visible, laneMode, { allItems: ctx.items ?? [], queries: laneQueries }));
	const modeLabel: Record<LaneMode, string> = { none: 'None', assignee: 'Assignee', epic: 'Parent (epic)', story: 'Sub-tasks under their parent', query: 'Query lanes' };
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
	let pressed = $state(false);
	// A drop stays where it was dropped (optimistic) until the server's order has landed (see $lib/board/drag).
	let pins = $state.raw<Pin[]>([]);
	$effect(() => {
		const next = lanes.map((l, li) => {
			const lists = groupByColumn(l.items, columns);
			const pinned = applyPins(Object.fromEntries(lists.map((c, ci) => [`${li}:${ci}`, c])), pins);
			return lists.map((_, ci) => pinned[`${li}:${ci}`]!);
		});
		// While a card is pressed or dragged the lists stay as the drag library has them; this effect re-runs with the
		// latest data when `pressed` and `dragging` clear, so nothing that arrived meanwhile is lost.
		if (!dragging && !pressed) cols = next;
	});
	// svelte-dnd-action wires its listeners on the zone's children when its options change, which runs
	// before Svelte renders new cards. Re-run it once the DOM has caught up.
	let rendered = $state(0);
	$effect(() => {
		void cols;
		tick().then(() => rendered++);
	});

	/* Calm drag and drop: no layout shift at drag start, only the hovered column lights up, status zones are an
	   overlay on hovered columns that map two or more statuses, and reduced motion turns the animations off. */
	const motion = !prefersReducedMotion();
	const flipMs = motion ? DRAG_MS : 0;
	const HEADER_PX = 40; // the column header (h-10) sits above the overlay
	let drag = $state<{ id: string; from: number; status: string | null; h: number; allowed: Set<string> | null } | null>(null);
	let hover = $state<{ key: string; top: number; height: number; y: number } | null>(null);
	let grabH = 64;
	let stopTrack: (() => void) | undefined;
	function grab(e: Event) {
		const el = (e.target as HTMLElement | null)?.closest?.('[data-card-id]');
		if (el) grabH = el.getBoundingClientRect().height;
		if (!el || !ctx.canWrite || pressed) return;
		// From the press on, refetches and live hints wait (the column effect skips them) until the drop or release.
		pressed = true;
		const up = () => setTimeout(() => !dragging && (pressed = false), 0);
		window.addEventListener('mouseup', up, { once: true, capture: true });
		window.addEventListener('touchend', up, { once: true, capture: true });
	}
	function startDrag(id: string, ci: number) {
		const it = (ctx.items ?? []).find((x) => x.id === id);
		const status = it?.statusId ?? null;
		drag = { id, from: ci, status, h: grabH, allowed: dragTargets(space.config, it) };
		stopTrack?.();
		stopTrack = trackPointer((x, y) => {
			const h = hitContainer(x, y);
			hover = h ? { key: h.key, top: h.rect.top, height: h.rect.height, y } : null;
		});
	}
	function endDrag() {
		stopTrack?.();
		stopTrack = undefined;
		drag = null;
		hover = null;
	}
	const hoverCi = $derived(hover ? Number(hover.key.split(':')[1]) : -1);
	const overlay = $derived.by(() => {
		if (!drag || !hover || laneMode !== 'none') return null;
		const col = columns[hoverCi];
		if (!col) return null;
		const zones = zonesFor(col, drag.status, hoverCi === drag.from, drag.allowed);
		if (!zones.length) return null;
		return { ci: hoverCi, zones, active: zoneIndexAt(zones.length, hover.top + HEADER_PX, hover.height - HEADER_PX, hover.y) };
	});
	const blocked = (ci: number) => !!drag && drag.from !== ci && !columnAllowed(columns[ci]!, drag.allowed);
	const lift = (el?: HTMLElement) => el?.classList.add('drag-lift');
	const zoneOpts = (list: DItem[], ci: number) => ({
		items: list,
		type: 'card',
		flipDurationMs: rendered >= 0 ? flipMs : 0,
		dragDisabled: !ctx.canWrite,
		dropFromOthersDisabled: blocked(ci),
		dropTargetClasses: [],
		dropTargetStyle: {},
		morphDisabled: true,
		useCursorForDetection: true,
		dropAnimationDisabled: !motion,
		transformDraggedElement: lift
	});

	const selectedN = $derived(page.url.searchParams.get('item'));
	const selected = $derived(selectedN ? (ctx.items ?? []).find((i) => String(i.number) === selectedN || i.key === selectedN) : undefined);

	/* right-click menu on cards (inventory 42) */
	let cardMenu = $state<{ x: number; y: number; item: Item } | null>(null);
	function onContext(e: MouseEvent) {
		const id = (e.target as HTMLElement | null)?.closest?.('[data-card-id]')?.getAttribute('data-card-id');
		const it = id ? (ctx.items ?? []).find((x) => x.id === id) : undefined;
		if (!it) return;
		e.preventDefault();
		cardMenu = { x: e.clientX, y: e.clientY, item: it };
	}
	async function cardAction(it: Item, run: (sid: string) => Promise<Item | void>, fail: string) {
		const sid = ctx.sid;
		if (!sid) return;
		try {
			const r = await run(sid);
			if (r) qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, { ...r, position: it.position }));
			else await qc.invalidateQueries({ queryKey: qk.items(sid) });
		} catch (err) {
			toastError(err, fail);
		}
	}
	function cardItems(it: Item): CtxItem[] {
		const w = ctx.canWrite;
		const ci = columns.findIndex((c) => !!it.statusId && c.statuses.includes(it.statusId));
		const colItems = ci >= 0 ? scope.filter((x) => !!x.statusId && columns[ci]!.statuses.includes(x.statusId)) : scope;
		return [
			{ label: 'Open', onclick: () => goto(`/s/${ctx.key}/item/${it.number}`) },
			{ label: 'Copy link', onclick: () => navigator.clipboard?.writeText(`${location.origin}/browse/${it.key}`).then(() => toast('Link copied')).catch(() => {}) },
			{
				label: it.assignees.some((a) => a.login === me) ? 'Unassign me' : 'Assign to me',
				disabled: !w || !me,
				separator: true,
				onclick: () =>
					cardAction(it, (sid) => api('PATCH /items/:iid', { params: { iid: it.id }, body: { sid, assignees: it.assignees.some((a) => a.login === me) ? it.assignees.filter((a) => a.login !== me).map((a) => a.login) : [...it.assignees.map((a) => a.login), me!] } }), `Could not change ${it.key}`)
			},
			{ label: 'Top of column', disabled: !w, onclick: () => cardAction(it, (sid) => runBatch(sid, sendToOps(colItems, new Set([it.id]), 'top'), () => {}).then(() => undefined), `Could not move ${it.key}`) },
			{ label: 'Bottom of column', disabled: !w, onclick: () => cardAction(it, (sid) => runBatch(sid, sendToOps(colItems, new Set([it.id]), 'bottom'), () => {}).then(() => undefined), `Could not move ${it.key}`) },
			...columns
				.map((c, i) => ({ c, i }))
				.filter(({ c, i }) => i !== ci && c.statuses.length > 0)
				.map(({ c }) => ({
					label: `Move to ${c.name}`,
					disabled: !w,
					onclick: () => cardAction(it, (sid) => api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'status', value: c.statuses[0]! } }), `Could not move ${it.key}`)
				}))
		];
	}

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
		if (it) return openN(it);
		const k = viewKey(e);
		if (!k) return;
		// The open item view has its own letter keys (p = priority): let it go first and skip keys it handled.
		setTimeout(() => !e.defaultPrevented && runViewKey(e, k));
	}
	function runViewKey(e: KeyboardEvent, k: ViewKey) {
		if (k === 'o' && selected) {
			e.preventDefault();
			goto(`/s/${ctx.key}/item/${selected.number}`);
		} else if (k === 'e' && selected && ctx.canWrite) {
			e.preventDefault();
			focusEstimate(selected.id);
		} else if (k === 'n' || k === 'p') {
			const lists = columns.map((_, ci) => cols.flatMap((lane) => (lane[ci] ?? []).filter((x) => !x.isDndShadowItem)));
			const next = stepList(lists, selected?.id, k === 'n' ? 1 : -1);
			if (next) {
				e.preventDefault();
				openN(next);
			}
		}
	}
	function closePanel() {
		const sp = new URLSearchParams(page.url.search);
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { noScroll: true, keepFocus: true });
	}

	const setCell = (li: number, ci: number, list: DItem[]) => cols.map((lane, l) => (l === li ? lane.map((c, i) => (i === ci ? list : c)) : lane));
	function consider(li: number, ci: number, e: CustomEvent<DndEvent<DItem>>) {
		if (!drag) startDrag(e.detail.info.id, ci);
		dragging = true;
		cols = setCell(li, ci, e.detail.items);
	}
	function finalize(li: number, ci: number, e: CustomEvent<DndEvent<DItem>>) {
		const list = e.detail.items;
		cols = setCell(li, ci, list);
		const id = e.detail.info.id;
		const ov = overlay;
		const allowed = drag?.allowed ?? null;
		// Released over a column the workflow blocks: the drag library puts the card in the last allowed column it
		// crossed; refuse instead (inventory 10). The card snaps back when `dragging` clears.
		const overBlocked = hoverCi >= 0 && hoverCi !== ci && blocked(hoverCi);
		setTimeout(() => {
			dragging = false;
			pressed = false;
			endDrag();
		}, 0);
		if (!list.some((x) => x.id === id)) return; // the source column
		if (overBlocked) return;
		const item = (ctx.items ?? []).find((x) => x.id === id);
		if (!item || !ctx.sid) return;
		const col = columns[ci]!;
		const zone = ov && ov.ci === ci && ov.active >= 0 ? ov.zones[ov.active] : null;
		let statusId = resolveDropStatus(col, item.statusId, zone);
		if (allowed && statusId && !allowed.has(statusId)) statusId = col.statuses.find((s) => allowed.has(s)) ?? item.statusId;
		const after = afterItemIdFor(list, id);
		const idx = list.findIndex((x) => x.id === id);
		const position = positionBetween(list[idx - 1], list[idx + 1]);
		const before = groupByColumn(lanes[li]?.items ?? [], columns)[ci] ?? [];
		const wasAfter = before.some((x) => x.id === id) ? afterItemIdFor(before, id) : undefined;
		if (statusId === item.statusId && wasAfter === after) return;
		// Keep the card where it was dropped while the write, its live hint and the refetch land.
		pins = addPin(pins, { id, box: `${li}:${ci}`, afterId: after });
		setTimeout(() => (pins = pins.filter((p) => p.until >= Date.now())), PIN_MS + 50);
		moveItem(qc, ctx.sid, item, { statusId, afterItemId: after, position });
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
	// Working days when the space sets them (board settings, Working days).
	const daysLeft = $derived(sprint ? sprintDaysLeft(sprint, space.config) : null);

	// Days in column (board setting): history of the cards on the board only, cached for the session.
	const showDays = $derived(!!board.daysInColumn);
	let dayCache = $state.raw<Map<string, CacheEntry>>(new Map());
	let daysNow = $state(Date.now());
	$effect(() => {
		if (!showDays || !ctx.sid) return;
		const sid = ctx.sid;
		const onBoard = visible;
		dayCache = new Map(cacheFor(sid));
		void loadDays(sid, onBoard, async (ids) => (await api('GET /spaces/:sid/reports/history', { params: { sid }, query: { ids: ids.join(',') } })).items)
			.then((c) => {
				daysNow = Date.now();
				dayCache = new Map(c);
			})
			.catch(() => {
				/* dots stay hidden for cards whose history could not be read */
			});
	});
	const colStatuses = $derived(new Map(columns.flatMap((c) => c.statuses.map((s) => [s, c.statuses] as const))));
	function daysOf(it: Item): number | null {
		if (!showDays) return null;
		const e = dayCache.get(it.id);
		if (!e) return null;
		return daysInColumn(it, e.h, space.statuses, colStatuses.get(it.statusId ?? '') ?? [it.statusId ?? ''], daysNow, space.config.workingDays);
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head><title>{board.name} · boardapp</title></svelte:head>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex min-h-0 flex-1 flex-col px-4 pt-3 max-sm:px-2" oncontextmenu={onContext}>
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div class="min-w-0">
			<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <span>{space.name}</span></nav>
			<h1 class="truncate text-xl">{scrum ? (sprint?.title ?? board.name) : board.name}</h1>
			{#if sprintPick.active.length > 1}
				<label class="mt-1 flex items-center gap-2 text-sm text-muted">Sprint
					<select class="input h-8 w-auto" aria-label="Sprint shown on the board" value={sprint?.id} onchange={(e) => pickSprintId(e.currentTarget.value)}>
						{#each sprintPick.active as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
					</select>
				</label>
			{/if}
			{#if sprint?.goal}<p class="text-sm text-muted">Goal: {sprint.goal}</p>{/if}
		</div>
		{#if scrum && sprint}
			<div class="flex items-center gap-3">
				<span class="flex items-center gap-1 text-sm text-muted" title={`${fmtDate(sprint.startDate)} to ${fmtDate(sprintEnd(sprint))}`}>
					<Clock size={14} /><span data-testid="sprint-days-left">{daysLeft?.text}</span>
				</span>
				{#if ctx.canWrite}<button class="btn btn-primary" onclick={() => (completeOpen = true)}>Complete sprint</button>{/if}
			</div>
		{/if}
	</div>

	<div class="flex flex-wrap items-start gap-2">
		<div class="min-w-0 flex-1">
			<FilterBar {space} items={scope} shown={visible.length}>
				{#snippet extra()}
					<Menu label="Group" triggerClass="btn btn-sm {laneMode !== 'none' ? 'bg-selected text-link' : 'btn-subtle'}" width="w-60">
						{#snippet trigger()}<Rows3 size={14} /> Group{laneMode !== 'none' ? `: ${modeLabel[laneMode]}` : ''}{/snippet}
						{#snippet children(close)}
							{#each modes as m (m)}
								<button role="menuitemradio" aria-checked={laneMode === m} class="menu-item w-full {laneMode === m ? 'text-link' : ''}" onclick={() => { close(); setLaneMode(m); }}>
									<span class="w-4">{#if laneMode === m}<Check size={14} />{/if}</span>{modeLabel[m]}
								</button>
							{/each}
						{/snippet}
					</Menu>
					{#if laneMode !== 'none'}
						<button class="btn btn-subtle btn-sm" onclick={() => setAllLanes(collapsed.size < lanes.length)}>{collapsed.size < lanes.length ? 'Collapse all' : 'Expand all'}</button>
					{/if}
				{/snippet}
			</FilterBar>
		</div>
		{#if doneSplit.hidden.length || showOlder}
			<button class="btn btn-subtle btn-sm self-center text-link" aria-pressed={showOlder} onclick={() => (showOlder = !showOlder)}>
				{showOlder ? `Hide done items older than ${hideDoneDays(board)} days` : `Show older (${doneSplit.hidden.length} done)`}
			</button>
		{/if}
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
							<h2 class="truncate text-xs font-semibold tracking-wide uppercase">{col.name}<span class="sr-only">, {counts[ci]} items{points[ci] != null ? `, ${points[ci]} points` : ''}</span></h2>
							<span class="text-xs tabular-nums" aria-hidden="true">{counts[ci]}</span>
							{#if points[ci] != null}<span class="shrink-0 whitespace-nowrap rounded-pill bg-btn-secondary px-1.5 text-xs tabular-nums" aria-hidden="true" data-col-points title="Story points">{points[ci]} pts</span>{/if}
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
								{#if laneMode === 'story' && lane.epicKey}<TypeIcon type="Story" /><span class="font-mono text-xs text-muted">{lane.epicKey}</span>{/if}
								{#if laneMode === 'epic' && lane.epicKey}<TypeIcon type="Epic" /><span class="font-mono text-xs text-muted">{lane.epicKey}</span>{/if}
								<span class="truncate">{lane.name}</span>
								<span class="text-xs font-normal text-muted">{lane.items.length} {lane.items.length === 1 ? 'item' : 'items'}</span>
							</button>
						</h3>
						{#if !shut}
							<div class="flex gap-2">
								{#each columns as col, ci (col.name)}
									<div
										class="drop-col w-column flex min-h-16 shrink-0 flex-col gap-1.5 rounded-md bg-sunken p-2 {drag && hover?.key === `${li}:${ci}` && !blocked(ci) ? 'col-hover' : ''} {blocked(ci) ? 'col-blocked' : ''}"
										aria-label={`${lane.name}, ${col.name}`}
										role="list"
										data-drop-key={`${li}:${ci}`}
										use:dndzone={zoneOpts(cols[li]?.[ci] ?? [], ci)}
										onconsider={(e) => consider(li, ci, e)}
										onfinalize={(e) => finalize(li, ci, e)}
										onmousedowncapture={grab}
										ontouchstartcapture={grab}
									>
										{#each cols[li]?.[ci] ?? [] as it (it.id)}
											<div role="listitem" data-card-id={it.id} animate:flip={{ duration: flipMs, easing: cubicOut }}>
												{#if it.isDndShadowItem}
													<div class="drop-placeholder" style:height={`${drag?.h ?? 64}px`}></div>
												{:else}
													<Card item={it} {space} href={hrefFor(it)} flashBy={ctx.flashes.get(it.id)} selected={selected?.id === it.id} onopen={(e) => open(it, e)} extras={extrasOf(it)} stripe={stripeOf(it)} days={daysOf(it)} cover={!!board.cardCovers} />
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
				{#if shutCols.has(col.name)}
				<section class="flex w-10 shrink-0 flex-col items-center gap-2 rounded-md bg-sunken py-2" aria-label={`${col.name}, collapsed, ${counts[ci]} items`}>
					<button class="icon-btn size-7" aria-label={`Expand ${col.name}`} aria-expanded="false" onclick={() => toggleCol(col.name)}><ChevronRight size={16} /></button>
					<span class="text-xs tabular-nums text-muted">{counts[ci]}</span>
					<span class="text-xs font-semibold tracking-wide text-muted uppercase [writing-mode:vertical-rl]">{col.name}</span>
				</section>
				{:else}
				<section
					class="drop-col group/col w-column relative flex min-h-0 flex-col rounded-md bg-sunken {drag && hoverCi === ci && !blocked(ci) && overlay?.ci !== ci ? 'col-hover' : ''} {blocked(ci) ? 'col-blocked' : ''}"
					aria-labelledby={`col-${ci}`}
					data-drop-key={`0:${ci}`}
				>
					<header
						class="z-column-header flex h-10 shrink-0 items-center gap-2 rounded-t-md px-3 {wip === 'over' ? 'bg-wip-over-bg text-wip-over-text' : wip === 'under' ? 'bg-wip-under-bg text-wip-under-text' : 'text-muted'}"
					>
						<button class="icon-btn -ml-2 size-6" aria-label={`Collapse ${col.name}`} aria-expanded="true" onclick={() => toggleCol(col.name)}><ChevronDown size={14} /></button>
						<h2 id={`col-${ci}`} class="min-w-0 truncate text-xs font-semibold tracking-wide uppercase" title={col.name}>
							{col.name}
							<span class="sr-only">, {counts[ci]} items{points[ci] != null ? `, ${points[ci]} points` : ''}{wip === 'over' ? `, over the limit of ${col.max}` : wip === 'under' ? `, under the minimum of ${col.min}` : ''}</span>
						</h2>
						<span class="text-xs tabular-nums" aria-hidden="true">{counts[ci]}</span>
						{#if points[ci] != null}<span class="shrink-0 whitespace-nowrap rounded-pill bg-btn-secondary px-1.5 text-xs tabular-nums" aria-hidden="true" data-col-points title="Story points">{points[ci]} pts</span>{/if}
						<span class="ml-auto flex shrink-0 items-center gap-1 text-xs whitespace-nowrap" aria-hidden="true">
							{#if wip === 'over'}<TriangleAlert size={12} />{counts[ci]} of max {col.max}
							{:else if wip === 'under'}<ArrowDownToLine size={12} />{counts[ci]} of min {col.min}
							{:else if col.min != null || col.max != null}{[col.min != null ? `min ${col.min}` : '', col.max != null ? `max ${col.max}` : ''].filter(Boolean).join(' · ')}{/if}
						</span>
					</header>

					<!-- Status zones: an overlay (nothing moves underneath), only on the hovered column, only when it maps two or more statuses. -->
					{#if overlay && overlay.ci === ci}
						<div class="pointer-events-none absolute inset-x-1 top-10 bottom-1 z-10 flex flex-col gap-1" data-status-zones>
							{#each overlay.zones as st, zi (st ?? '')}
								{#if st === null}
									<div class="flex-1"></div>
								{:else}
									<div class="status-zone flex flex-1 items-center justify-center rounded-sm {overlay.active === zi ? 'status-zone-active' : ''}" data-drop-zone={st}>
										<StatusLozenge status={space.statuses.find((s) => s.id === st)} />
									</div>
								{/if}
							{/each}
						</div>
					{/if}

					<div
						class="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2"
						use:dndzone={zoneOpts(cols[0]?.[ci] ?? [], ci)}
						onconsider={(e) => consider(0, ci, e)}
						onfinalize={(e) => finalize(0, ci, e)}
						onmousedowncapture={grab}
						ontouchstartcapture={grab}
					>
						{#each cols[0]?.[ci] ?? [] as it (it.id)}
							<div data-card-id={it.id} animate:flip={{ duration: flipMs, easing: cubicOut }}>
								{#if it.isDndShadowItem}
									<div class="drop-placeholder" style:height={`${drag?.h ?? 64}px`}></div>
								{:else}
									<Card item={it} {space} href={hrefFor(it)} flashBy={ctx.flashes.get(it.id)} selected={selected?.id === it.id} onopen={(e) => open(it, e)} extras={extrasOf(it)} stripe={stripeOf(it)} days={daysOf(it)} cover={!!board.cardCovers} />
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
				{/if}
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

{#if cardMenu}
	<ContextMenu x={cardMenu.x} y={cardMenu.y} label={`${cardMenu.item.key} actions`} items={cardItems(cardMenu.item)} onclose={() => (cardMenu = null)} />
{/if}

<style>
	/* Only colour changes while dragging: no outline on every column, no size changes. */
	.drop-col {
		transition:
			background-color 150ms ease-out,
			opacity 150ms ease-out;
	}
	:global(.col-hover) {
		background: var(--ba-drop-bg);
		box-shadow: inset 0 0 0 1px var(--ba-drop-border);
	}
	:global(.col-blocked) {
		opacity: 0.45;
	}
	.drop-placeholder {
		border-radius: var(--ba-radius-sm);
		border: 1px dashed var(--ba-drop-border);
		background: var(--ba-drop-bg);
	}
	.status-zone {
		border: 2px dashed var(--ba-border-input);
		background: var(--ba-surface-sunken);
		opacity: 0.96;
		transition:
			background-color 120ms ease-out,
			border-color 120ms ease-out;
	}
	:global(.status-zone-active) {
		border-color: var(--ba-drop-border);
		background: var(--ba-drop-bg);
	}
	:global(.drag-lift) {
		box-shadow: var(--ba-shadow-drag);
		border-radius: var(--ba-radius-sm);
		cursor: grabbing;
	}
	@media (prefers-reduced-motion: reduce) {
		.drop-col,
		.status-zone {
			transition: none;
		}
	}
</style>
