<!-- S05: board. Columns from the board config, drag and drop, WIP limits, active sprint, filters. -->
<script lang="ts">
	import { featureOn } from '#lib/settings/tabs.js';
	import type { Board, BoardColumn, Item, User } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { tick, untrack } from 'svelte';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { fadeQuick, fold, MOTION_MS } from '#lib/ui/motion.js';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { DRAG_MS, PIN_MS, addPin, applyPins, dragTargets, columnAllowed, hitContainer, prefersReducedMotion, trackPointer, zoneIndexAt, zonesFor, type Pin } from '#lib/board/drag.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { liveSearch } from '#lib/liveUrl.js';
	import { api } from '#lib/api.js';
	import { afterItemIdFor, compileMiniQuery, fmtDate, groupByColumn, resolveDropStatus, sprintEnd, wipState } from '#lib/board.js';
	import { hideDoneDays, kanbanSplit, pickSprint, splitOldDone } from '#lib/board/kanban.js';
	import { cardColor, cardExtras } from '#lib/board/cards.js';
	import { focusEstimate, stepList, viewKey, type ViewKey } from '#lib/board/keys.js';
	import { groupLanes, hasCollapsed, laneModeFor, laneModes, loadCollapsed, loadRecentLanes, saveCollapsed, saveRecentLane, type LaneMode } from '#lib/board/swimlanes.js';
	import { CARD_DEFAULT_FIELDS } from '@boardapp/shared';
	import { CARD_FIELD_LABELS, effectiveLayout, filterString, loadLayoutDraft, saveLayoutDraft, savedView, toConfigView, urlHasView, viewDiff, type Layout, type ViewState } from '#lib/board/view.js';
	import { cardMenuItems, type CardMenuActions } from '#lib/board/cardMenu.js';
	import { boardPatch, addStatusColumn, moveColumn, newStatusOptions, renameColumn, setColumnLimits, type ColumnResult } from '#lib/board/columnOps.js';
	import { composerFields, insertTarget, type ComposerDraft } from '#lib/board/composer.js';
	import { isSpeakers, speakersOf, standupsOn } from '#lib/board/standup.js';
	import { spaceTypes } from '#lib/board/statusTypes.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import { FILTER_PARAMS, decodeFilter } from '#lib/filterUrl.js';
	import { applyFilter } from '#lib/filters/apply.js';
	import FilterBar from '#lib/filters/FilterBar.svelte';
	import Card from '#lib/board/Card.svelte';
	import Composer from '#lib/board/Composer.svelte';
	import CardDialogs, { type CardDialog } from '#lib/board/CardDialogs.svelte';
	import BoardMinimap from '#lib/board/BoardMinimap.svelte';
	import InsightsPanel from '#lib/board/InsightsPanel.svelte';
	import StandupPanel from '#lib/board/StandupPanel.svelte';
	import ItemPanel from '#lib/item/ItemPanel.svelte';
	import { stepItem } from '#lib/item/jk.js';
	import CompleteSprintDialog from '#lib/sprint/CompleteSprintDialog.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { moveItem, patchItem, positionBetween } from '#lib/item/actions.js';
	import { archiveItem, copyText, deleteItem, removeFromSprint, setParentOf, toggleFlag } from '#lib/item/quickActions.js';
	import { membersFor } from '#lib/item/transition.js';
	import { newRequestId, qk, replaceItem, fetchSpace } from '#lib/queries.js';
	import { getSpaceCtx, isTyping, ui } from '#lib/ui.svelte.js';
	import { toastError } from '#lib/toast.svelte.js';
	import Menu from '#lib/ui/Menu.svelte';
	import ContextMenu, { type CtxItem } from '#lib/board/ContextMenu.svelte';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { sendToOps } from '#lib/backlog/bulk.js';
	import { runBatch } from '#lib/batch.js';
	import { toast } from '#lib/toast.svelte.js';
	import { putStatuses } from '#lib/settings/statuses.js';
	import { sprintDaysLeft } from '#lib/sprint/daysLeft.js';
	import { cacheFor, daysInColumn, loadDays, type CacheEntry } from '#lib/board/daysInColumn.js';
	// Installs the history route on the mock (the days-in-column dots read it).
	import '#lib/reports/history.js';
	import { ArrowDownToLine, Check, Rows3, ChevronDown, ChevronRight, Clock, Ellipsis, Maximize2, Minimize2, Plus, SlidersHorizontal, TrendingUp, TriangleAlert, UsersRound } from '@lucide/svelte';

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
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('sprint', id);
		goto(`?${sp}`, { replace: true, reset: false });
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
	const boardKey = $derived(`${ctx.key}:${board.id}`);

	/* View (rows 29 to 32): the person's layout draft over the board's saved view. */
	const saved = $derived(savedView(board));
	let layoutDraft = $state.raw<Partial<Layout> | null>(null);
	$effect(() => {
		layoutDraft = loadLayoutDraft(boardKey);
	});
	const layout = $derived(effectiveLayout(board, layoutDraft));
	function setLayout(p: Partial<Layout>) {
		const next = { ...layout, ...p };
		layoutDraft = next;
		saveLayoutDraft(boardKey, next);
	}
	const flexCols = $derived(layout.columnSize === 'flex');
	const boardScroll = $derived(layout.scroll === 'board');

	// Collapsed columns (inventory 47), saved per board in this browser; the saved view gives the first state.
	let shutCols = $state.raw<Set<string>>(new Set());
	$effect(() => {
		const k = `${boardKey}:cols`;
		const fallback = saved.collapsed;
		shutCols = untrack(() => (hasCollapsed(k) ? loadCollapsed(k) : new Set(fallback)));
	});
	function setShutCols(next: Set<string>) {
		shutCols = next;
		saveCollapsed(`${boardKey}:cols`, next);
	}
	function toggleCol(name: string) {
		const next = new Set(shutCols);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		setShutCols(next);
	}
	function setAllLanes(shut: boolean) {
		collapsed = shut ? new Set(lanes.map((l) => l.id)) : new Set();
		saveCollapsed(boardKey, collapsed);
	}
	// Kanban: done items closed more than N days ago are hidden until "Show older" (inventory 16).
	let showOlder = $state(false);
	const doneSplit = $derived(splitOldDone(fullScope, space.statuses, showOlder ? 0 : hideDoneDays(board)));
	const scope = $derived(doneSplit.shown);
	const filtered = $derived(applyFilter(scope, filter, space, me));
	const counts = $derived(groupByColumn(scope, columns).map((c) => c.length));
	// Story point totals per column, over the same scope as the counts (null when no card in the column has points).
	const points = $derived(
		groupByColumn(scope, columns).map((c) => (featureOn(space.config, 'estimation') && c.some((i) => i.points != null) ? c.reduce((n, i) => n + (i.points ?? 0), 0) : null))
	);

	/* Stand-up mode (row 33): full screen, one person at a time. */
	let standup = $state(false);
	let speakerAt = $state(0);
	const speakers = $derived(standup ? speakersOf(filtered) : []);
	const speaker = $derived(standup ? speakers[speakerAt] : undefined);
	const visible = $derived(speaker ? filtered.filter((i) => isSpeakers(i, speaker.id)) : filtered);
	function startStandup() {
		speakerAt = 0;
		standup = true;
		setFull(true);
	}
	function endStandup() {
		standup = false;
		setFull(false);
	}

	/* Full screen (row 34): the board covers the app chrome; the browser's full screen too when it allows it. */
	let full = $state(false);
	let native = false;
	async function setFull(on: boolean) {
		full = on;
		try {
			if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) {
				await document.documentElement.requestFullscreen();
				native = true;
			} else if (!on && document.fullscreenElement) {
				native = false;
				await document.exitFullscreen();
			}
		} catch {
			native = false; // not allowed here: the board still covers the page
		}
		if (!on) standup = false;
	}
	function onFullChange() {
		if (!document.fullscreenElement && native) {
			native = false;
			full = false;
			standup = false;
		}
	}

	// Swimlanes: the URL's `lanes=` overrides the board's saved grouping for this view.
	const modes = $derived(laneModes(board));
	const laneMode = $derived(laneModeFor(board, page.url.searchParams.get('lanes')));
	const laneQueries = $derived(
		(board.swimlanes.queries ?? []).map((q) => ({ name: q.name, match: compileMiniQuery(q.query, space, me, ctx.items ?? []) }))
	);
	const lanes = $derived(
		groupLanes(visible, laneMode, { allItems: ctx.items ?? [], queries: laneQueries, priorities: space.priorities, types: spaceTypes(space.config) })
	);
	const modeLabel: Record<LaneMode, string> = {
		none: 'None',
		assignee: 'Assignee',
		epic: 'Parent (epic)',
		story: 'Sub-tasks under their parent',
		priority: 'Priority',
		type: 'Work type',
		label: 'Label',
		query: 'Query lanes'
	};
	let recentLanes = $state<LaneMode[]>([]);
	$effect(() => {
		recentLanes = loadRecentLanes();
	});
	const recentShown = $derived(recentLanes.filter((m) => modes.includes(m)));
	function setLaneMode(m: string) {
		const sp = new URLSearchParams(liveSearch(page.url));
		const cfg = laneModeFor(board, null);
		if (m === cfg) sp.delete('lanes');
		else sp.set('lanes', m);
		recentLanes = saveRecentLane(m as LaneMode);
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { replace: true, reset: false });
	}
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

	/* Saved view (row 32): Save and Reset show while the current view differs from the saved one. */
	const current = $derived<ViewState>({ ...layout, filter: filterString(page.url.searchParams), lanes: laneMode, collapsed: [...shutCols].sort() });
	const differs = $derived(viewDiff(current, saved).length > 0);
	/** Board URL with the saved view's filters and grouping, keeping the other params (item, sprint). */
	function savedViewUrl(): string {
		const sp = new URLSearchParams(liveSearch(page.url));
		for (const p of [...FILTER_PARAMS, 'lanes']) sp.delete(p);
		for (const [k, v] of new URLSearchParams(saved.filter)) sp.set(k, v);
		const qs = sp.toString();
		return `${page.url.pathname}${qs ? '?' + qs : ''}`;
	}
	// The saved filters apply once when the board opens without filters or grouping in its URL.
	let appliedSaved = false;
	$effect(() => {
		const f = saved.filter;
		if (appliedSaved) return;
		appliedSaved = true;
		untrack(() => {
			if (f && !urlHasView(page.url.searchParams)) goto(savedViewUrl(), { replace: true, reset: false });
		});
	});
	function resetView() {
		layoutDraft = null;
		saveLayoutDraft(boardKey, null);
		setShutCols(new Set(saved.collapsed));
		goto(savedViewUrl(), { replace: true, reset: false });
	}
	let savingView = $state(false);
	async function saveView() {
		if (!ctx.sid || !ctx.isAdmin) return;
		savingView = true;
		const view = toConfigView(current, board);
		const next: Board = { ...board, view };
		if (!view) delete next.view;
		if (await writeBoard({ ok: true, board: next }, 'View saved for everyone')) {
			layoutDraft = null;
			saveLayoutDraft(boardKey, null);
		}
		savingView = false;
	}

	/* Board config writes from the board (admins): column menu, rename in place, add a status column. */
	async function writeBoard(r: ColumnResult, done: string): Promise<boolean> {
		if (!r.ok) {
			toast(r.error, 'error');
			return false;
		}
		const sid = ctx.sid;
		if (!sid) return false;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: boardPatch(space.config, r.board) } });
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(done, 'success');
			return true;
		} catch (e) {
			toastError(e, 'Could not change the board');
			return false;
		}
	}
	let renamingCol = $state<string | null>(null);
	let colName = $state('');
	function startRename(name: string) {
		if (!ctx.isAdmin) return;
		renamingCol = name;
		colName = name;
	}
	async function finishRename(save: boolean) {
		const from = renamingCol;
		renamingCol = null;
		if (!save || !from || colName.trim() === from) return;
		const to = colName.trim();
		if (await writeBoard(renameColumn(board, from, to), `Column renamed to ${to}`) && shutCols.has(from)) {
			const next = new Set(shutCols);
			next.delete(from);
			next.add(to);
			setShutCols(next);
		}
	}
	let limitCol = $state<BoardColumn | null>(null);
	let limitOpen = $state(false);
	// Number inputs bind numbers (null when empty).
	let limitMin = $state<number | string | null>(null);
	let limitMax = $state<number | string | null>(null);
	function openLimit(c: BoardColumn) {
		limitCol = c;
		limitMin = c.min;
		limitMax = c.max;
		limitOpen = true;
	}
	const toLimit = (v: number | string | null) => (v == null || String(v).trim() === '' ? null : Number(v));
	async function saveLimit() {
		if (!limitCol) return;
		if (await writeBoard(setColumnLimits(board, limitCol.name, toLimit(limitMin), toLimit(limitMax)), `Limits of ${limitCol.name} saved`)) limitOpen = false;
	}
	let addColOpen = $state(false);
	let addColName = $state('');
	let addColCat = $state<'todo' | 'inprogress' | 'done'>('inprogress');
	let addingCol = $state(false);
	async function addColumn(e: SubmitEvent) {
		e.preventDefault();
		const sid = ctx.sid;
		if (!sid || addingCol) return;
		const name = addColName.trim();
		const opts = newStatusOptions(space.statuses, name, addColCat);
		if (!opts.ok) return toast(opts.error, 'error');
		if (board.columns.some((c) => c.name.toLowerCase() === name.toLowerCase())) return toast(`There is already a column called ${name}.`, 'error');
		addingCol = true;
		try {
			const statuses = await putStatuses(qc, sid, opts.options);
			const st = statuses?.find((s) => s.name.toLowerCase() === name.toLowerCase());
			if (!st) return;
			// The status write bumped nothing in the config, but read it fresh so the column lands on the newest version.
			const fresh = await fetchSpace(sid);
			const b = fresh.config.boards.find((x) => x.id === board.id) ?? fresh.config.boards[0]!;
			const r = addStatusColumn(b, name, st.id);
			if (!r.ok) return toast(r.error, 'error');
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: fresh.config.rev, patch: boardPatch(fresh.config, r.board) } });
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(`${name} added as a status and a column`, 'success');
			addColOpen = false;
			addColName = '';
		} catch (err) {
			toastError(err, 'Could not add the column');
		} finally {
			addingCol = false;
		}
	}

	/* Inline summary editor (row 9) and inline create (rows 4 and 5): at the bottom of a column (creatingIn) or between
	   two cards (insertAt, gap = index of the card below). */
	let editingId = $state<string | null>(null);
	let creatingIn = $state<number | null>(null);
	let insertAt = $state<{ ci: number; gap: number } | null>(null);

	type DItem = Item & { isDndShadowItem?: boolean };
	/** Cards per lane, then per column. Without swimlanes there is one lane. */
	let cols = $state.raw<DItem[][][]>([]);
	let dragging = $state(false);
	let pressed = $state(false);
	// A drop stays where it was dropped (optimistic) until the server's order has landed (see #lib/board/drag).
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
		if (!el || !ctx.canWrite || pressed || busyCard) return;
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
	/** A card is being edited or a composer sits inside a column: no dragging until it closes. */
	const busyCard = $derived(!!editingId || insertAt != null);
	const zoneOpts = (list: DItem[], ci: number) => ({
		items: list,
		type: 'card',
		flipDurationMs: rendered >= 0 ? flipMs : 0,
		dragDisabled: !ctx.canWrite || busyCard,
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

	/* Card menu (rows 8, 10, 171): right-click or the card's ... button. */
	let cardMenu = $state<{ x: number; y: number; item: Item; parent?: Item } | null>(null);
	let dialog = $state<CardDialog>(null);
	function onContext(e: MouseEvent) {
		const id = (e.target as HTMLElement | null)?.closest?.('[data-card-id]')?.getAttribute('data-card-id');
		const it = id ? (ctx.items ?? []).find((x) => x.id === id) : undefined;
		if (!it) return;
		e.preventDefault();
		cardMenu = { x: e.clientX, y: e.clientY, item: it };
	}
	function menuAt(el: HTMLElement, it: Item, parent?: Item) {
		const r = el.getBoundingClientRect();
		cardMenu = { x: r.left, y: r.bottom + 4, item: it, parent };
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
	const colItemsOf = (it: Item) => {
		const ci = columns.findIndex((c) => !!it.statusId && c.statuses.includes(it.statusId));
		return ci >= 0 ? scope.filter((x) => !!x.statusId && columns[ci]!.statuses.includes(x.statusId)) : scope;
	};
	const actions: CardMenuActions = {
		open: (it) => goto(`/s/${ctx.key}/item/${it.number}`),
		edit: (it) => (editingId = it.id),
		copyLink: (it) => copyText(`${location.origin}/browse/${it.key}`, 'Link copied'),
		copyKey: (it) => copyText(it.key, `${it.key} copied`),
		toggleAssignMe: (it) =>
			cardAction(it, (sid) => api('PATCH /items/:iid', { params: { iid: it.id }, body: { sid, assignees: it.assignees.some((a) => a.login === me) ? it.assignees.filter((a) => a.login !== me).map((a) => a.login) : [...it.assignees.map((a) => a.login), me!] } }), `Could not change ${it.key}`),
		rank: (it, where) => cardAction(it, (sid) => runBatch(sid, sendToOps(colItemsOf(it), new Set([it.id]), where), () => {}).then(() => undefined), `Could not move ${it.key}`),
		moveTo: (it, c) => cardAction(it, (sid) => api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'status', value: c.statuses[0]! } }), `Could not move ${it.key}`),
		link: (it) => (dialog = { kind: 'link', item: it }),
		parent: (it) => (dialog = { kind: 'parent', item: it }),
		labels: (it) => (dialog = { kind: 'labels', item: it }),
		cover: (it) => (dialog = { kind: 'cover', item: it }),
		flag: (it) => ctx.sid && toggleFlag(qc, ctx.sid, it),
		removeFromSprint: (it) => ctx.sid && removeFromSprint(qc, ctx.sid, it),
		archive: (it) => ctx.sid && archiveItem(qc, ctx.sid, it),
		remove: async (it) => {
			const sid = ctx.sid;
			if (!sid) return;
			const ok = await confirmDialog({ title: `Delete ${it.key}?`, message: `${it.title} is deleted on GitHub for everyone. Archive it instead if you may need it again.`, confirmLabel: 'Delete', tone: 'danger' });
			if (ok) await deleteItem(qc, sid, it);
		}
	};
	function cardItems(it: Item): CtxItem[] {
		return cardMenuItems(it, { canWrite: ctx.canWrite, me, columns, inSprint: scrum && !!sprint, actions });
	}
	/* The parent tag's menu (row 179). */
	function parentItems(it: Item, p: Item): CtxItem[] {
		return [
			{ label: `Open ${p.key}`, onclick: () => openN(p) },
			{ label: 'Change parent', disabled: !ctx.canWrite, onclick: () => (dialog = { kind: 'parent', item: it }) },
			{ label: 'Remove parent', disabled: !ctx.canWrite, onclick: () => ctx.sid && setParentOf(qc, ctx.sid, it, null).then((ok) => ok && toast(`${it.key} has no parent now`)) }
		];
	}
	async function saveTitle(it: Item, title: string) {
		editingId = null;
		if (ctx.sid) await patchItem(qc, ctx.sid, it, { title }, { title });
	}

	function hrefFor(it: Item) {
		return `/s/${ctx.key}/item/${it.number}`;
	}
	function open(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
	function openN(it: Item) {
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
	/** j and k walk the cards column by column, top to bottom, the order they read on screen. */
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && full && !selected && !cardMenu && !dialog && !document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) {
			setFull(false);
			return;
		}
		// "-" collapses or expands every swimlane (row 198).
		if (e.key === '-' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e) && laneMode !== 'none' && lanes.length && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
			e.preventDefault();
			setAllLanes(collapsed.size < lanes.length);
			return;
		}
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
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { reset: false });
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

	/* Inline create (rows 4 and 5): at the bottom of a column, or between two cards (gap = index of the card below). */
	const composerTypes = $derived(spaceTypes(space.config).filter((t) => (space.config.workTypes.levels[t] ?? 0) === 0));
	let people = $state<User[]>([]);
	$effect(() => {
		const sid = ctx.sid;
		if ((creatingIn == null && insertAt == null) || !sid || people.length) return;
		void membersFor(qc, sid).then((u) => (people = u));
	});
	async function createIn(ci: number, d: ComposerDraft, gap: number | null): Promise<boolean> {
		const sid = ctx.sid;
		if (!sid) return false;
		const status = columns[ci]!.statuses[0];
		const list = (cols[0]?.[ci] ?? []).filter((x) => !x.isDndShadowItem);
		const target = insertTarget(list, gap);
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: {
					repo: space.config.defaultRepo || space.repos[0]!.id,
					type: d.type || 'Task',
					title: d.title,
					fields: composerFields(d, status, scrum && sprint ? sprint.id : null),
					...(d.assignee ? { assignees: [d.assignee] } : {}),
					...(target.afterItemId ? { afterItemId: target.afterItemId } : {}),
					clientRequestId: newRequestId()
				}
			});
			// Between two cards: the optimistic position keeps it there until the next refetch brings GitHub's order.
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, target.afterItemId ? { ...item, position: target.position } : item));
			if (insertAt && gap != null) insertAt = { ci, gap: gap + 1 };
			return true;
		} catch (e) {
			toastError(e, 'Could not create the item');
			return false;
		}
	}

	let completeOpen = $state(false);
	// Working days when the space sets them (board settings, Working days).
	const daysLeft = $derived(sprint ? sprintDaysLeft(sprint, space.config) : null);

	/* Insights side panel (row 27). */
	let insightsOpen = $state(false);

	// Days in column (board setting) and the Insights panel: history of the cards on the board only, cached for the session.
	const showDays = $derived(!!board.daysInColumn);
	let dayCache = $state.raw<Map<string, CacheEntry>>(new Map());
	let daysNow = $state(Date.now());
	let daysLoading = $state(false);
	$effect(() => {
		if ((!showDays && !insightsOpen) || !ctx.sid) return;
		const sid = ctx.sid;
		const onBoard = visible;
		dayCache = new Map(cacheFor(sid));
		daysLoading = true;
		void loadDays(sid, onBoard, async (ids) => (await api('GET /spaces/:sid/reports/history', { params: { sid }, query: { ids: ids.join(',') } })).items)
			.then((c) => {
				daysNow = Date.now();
				dayCache = new Map(c);
			})
			.catch(() => {
				/* dots stay hidden for cards whose history could not be read */
			})
			.finally(() => (daysLoading = false));
	});
	const colStatuses = $derived(new Map(columns.flatMap((c) => c.statuses.map((s) => [s, c.statuses] as const))));
	function rawDays(it: Item): number | null {
		const e = dayCache.get(it.id);
		if (!e) return null;
		return daysInColumn(it, e.h, space.statuses, colStatuses.get(it.statusId ?? '') ?? [it.statusId ?? ''], daysNow, space.config.workingDays);
	}
	const daysOf = (it: Item) => (showDays ? rawDays(it) : null);

	let scroller: HTMLDivElement | undefined = $state();
	const colClass = $derived(flexCols ? 'min-w-48 flex-1 basis-0' : 'w-column');
</script>

<svelte:window onkeydown={onKey} />
<svelte:document onfullscreenchange={onFullChange} />
<svelte:head><title>{board.name} · boardapp</title></svelte:head>

{#snippet cardView(it: DItem, ci: number, idx: number, list: DItem[])}
	{#if insertAt && insertAt.ci === ci && insertAt.gap === idx}
		<div class="mb-1.5">
			<Composer label={`New item in ${columns[ci]!.name} after ${list[idx - 1]?.key ?? ''}`} types={composerTypes} {people} onsubmit={(d) => createIn(ci, d, insertAt?.gap ?? idx)} onclose={() => (insertAt = null)} />
		</div>
	{/if}
	{#if ctx.canWrite && laneMode === 'none' && idx > 0 && !insertAt && creatingIn == null && !dragging}
		<button
			type="button"
			class="insert-gap absolute inset-x-3 -top-[7px] z-[2] flex h-2 items-center justify-center opacity-0 hover:opacity-100 focus-visible:opacity-100"
			aria-label={`Add an item between ${list[idx - 1]?.key} and ${it.key}`}
			title="Add an item here"
			onclick={() => {
				creatingIn = null;
				insertAt = { ci, gap: idx };
			}}><span class="h-0.5 flex-1 rounded-pill bg-accent"></span><span class="flex size-4 items-center justify-center rounded-full bg-accent text-on-accent"><Plus size={12} /></span><span class="h-0.5 flex-1 rounded-pill bg-accent"></span></button
		>
	{/if}
	<Card
		item={it}
		{space}
		href={hrefFor(it)}
		flashBy={ctx.flashes.get(it.id)}
		selected={selected?.id === it.id}
		onopen={(e) => open(it, e)}
		extras={extrasOf(it)}
		stripe={stripeOf(it)}
		days={daysOf(it)}
		cover={!!board.cardCovers}
		hide={layout.hide}
		editing={editingId === it.id}
		onedit={ctx.canWrite ? () => (editingId = it.id) : undefined}
		onsave={(t) => saveTitle(it, t)}
		oncancel={() => (editingId = null)}
		onmenu={(el) => menuAt(el, it)}
		onparentmenu={(el, p) => menuAt(el, it, p)}
		onopenitem={(c, e) => open(c, e)}
	/>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex min-h-0 flex-1 flex-col px-4 pt-3 max-sm:px-2 {full ? 'board-full' : ''}" oncontextmenu={onContext} data-testid="board-root" data-full={full ? 'true' : undefined}>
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
		<div class="flex flex-wrap items-center gap-2">
			{#if scrum && sprint}
				<span class="flex items-center gap-1 text-sm text-muted" title={`${fmtDate(sprint.startDate)} to ${fmtDate(sprintEnd(sprint))}`}>
					<Clock size={14} /><span data-testid="sprint-days-left">{daysLeft?.text}</span>
				</span>
			{/if}
			{#if standupsOn(space.config) && !standup}
				<button class="btn btn-subtle btn-sm" onclick={startStandup}><UsersRound size={14} /> Stand-up</button>
			{/if}
			<button class="btn btn-sm {insightsOpen ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={insightsOpen} onclick={() => (insightsOpen = !insightsOpen)}><TrendingUp size={14} /> Insights</button>
			<button class="icon-btn size-8" aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen (Esc)' : 'Full screen'} aria-pressed={full} onclick={() => setFull(!full)}>
				{#if full}<Minimize2 size={16} />{:else}<Maximize2 size={16} />{/if}
			</button>
			{#if scrum && sprint && ctx.canWrite}<button class="btn btn-primary" onclick={() => (completeOpen = true)}>Complete sprint</button>{/if}
		</div>
	</div>

	{#if standup}
		<div class="mt-2" transition:fold><StandupPanel {speakers} bind:at={speakerAt} onend={endStandup} /></div>
	{/if}

	<div class="flex flex-wrap items-start gap-2">
		<div class="min-w-0 flex-1">
			<FilterBar {space} items={scope} shown={visible.length}>
				{#snippet extra()}
					<Menu label="Group" triggerClass="btn btn-sm {laneMode !== 'none' ? 'bg-selected text-link' : 'btn-subtle'}" width="w-60">
						{#snippet trigger()}<Rows3 size={14} /> Group{laneMode !== 'none' ? `: ${modeLabel[laneMode]}` : ''}{/snippet}
						{#snippet children(close)}
							{#if recentShown.length}
								<p class="px-3 pt-1 text-xs font-semibold tracking-wide text-muted uppercase" id="group-recent">Recent</p>
								<div role="group" aria-labelledby="group-recent">
									{#each recentShown as m (m)}
										<button role="menuitem" class="menu-item w-full" onclick={() => { close(); setLaneMode(m); }}><span class="w-4"></span>{modeLabel[m]}</button>
									{/each}
								</div>
								<div class="my-1 border-t border-line"></div>
							{/if}
							{#each modes as m (m)}
								<button role="menuitemradio" aria-checked={laneMode === m} class="menu-item w-full {laneMode === m ? 'text-link' : ''}" onclick={() => { close(); setLaneMode(m); }}>
									<span class="w-4">{#if laneMode === m}<Check size={14} />{/if}</span>{modeLabel[m]}
								</button>
							{/each}
							{#if laneMode !== 'none'}
								<div class="my-1 border-t border-line"></div>
								<button role="menuitem" class="menu-item w-full" onclick={() => { close(); setLaneMode('none'); }}><span class="w-4"></span>Clear grouping</button>
							{/if}
						{/snippet}
					</Menu>
					{#if laneMode !== 'none'}
						<button class="btn btn-subtle btn-sm" title="Collapse or expand all lanes (-)" onclick={() => setAllLanes(collapsed.size < lanes.length)}>{collapsed.size < lanes.length ? 'Collapse all' : 'Expand all'}</button>
					{/if}
					<Menu label="View settings" triggerClass="btn btn-subtle btn-sm" width="w-64" align="right">
						{#snippet trigger()}<SlidersHorizontal size={14} /> View{/snippet}
						{#snippet children()}
							<div class="flex flex-col gap-2 px-3 py-2 text-sm">
								<fieldset>
									<legend class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Column size</legend>
									<label class="flex items-center gap-2"><input type="radio" name="col-size" checked={!flexCols} onchange={() => setLayout({ columnSize: 'fixed' })} /> Fixed width</label>
									<label class="flex items-center gap-2"><input type="radio" name="col-size" checked={flexCols} onchange={() => setLayout({ columnSize: 'flex' })} /> Fill the board width</label>
								</fieldset>
								<fieldset>
									<legend class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Scrolling</legend>
									<label class="flex items-center gap-2"><input type="radio" name="scroll" checked={!boardScroll} onchange={() => setLayout({ scroll: 'column' })} /> Each column scrolls</label>
									<label class="flex items-center gap-2"><input type="radio" name="scroll" checked={boardScroll} onchange={() => setLayout({ scroll: 'board' })} /> The whole board scrolls</label>
								</fieldset>
								<fieldset>
									<legend class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Fields on cards</legend>
									{#each CARD_DEFAULT_FIELDS as f (f)}
										<label class="flex items-center gap-2"><input type="checkbox" checked={!layout.hide.includes(f)} onchange={(e) => setLayout({ hide: e.currentTarget.checked ? layout.hide.filter((x) => x !== f) : [...layout.hide, f] })} /> {CARD_FIELD_LABELS[f]}</label>
									{/each}
								</fieldset>
							</div>
						{/snippet}
					</Menu>
					{#if differs}
						<span class="flex items-center gap-1" role="group" aria-label="This view differs from the saved view">
							<button class="btn btn-subtle btn-sm" onclick={resetView}>Reset</button>
							{#if ctx.isAdmin}<button class="btn btn-secondary btn-sm" disabled={savingView} onclick={saveView}>{savingView ? 'Saving…' : 'Save view'}</button>{/if}
						</span>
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

	<div class="flex min-h-0 flex-1 gap-3 max-md:flex-col">
		<div class="flex min-h-0 min-w-0 flex-1 flex-col">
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
								<div class="{colClass} flex h-9 shrink-0 items-center gap-2 rounded-md px-3 {wip === 'over' ? 'bg-wip-over-bg text-wip-over-text' : wip === 'under' ? 'bg-wip-under-bg text-wip-under-text' : 'bg-sunken text-muted'}">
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
										<ChevronRight size={16} class="chev" />
										{#if laneMode === 'assignee'}<Avatar user={lane.user} size={20} />{/if}
										{#if laneMode === 'story' && lane.epicKey}<TypeIcon type="Story" /><span class="font-mono text-xs text-muted">{lane.epicKey}</span>{/if}
										{#if laneMode === 'epic' && lane.epicKey}<TypeIcon type="Epic" /><span class="font-mono text-xs text-muted">{lane.epicKey}</span>{/if}
										{#if laneMode === 'type' && !lane.rest}<TypeIcon type={lane.name} label={false} />{/if}
										<span class="truncate">{lane.name}</span>
										<span class="text-xs font-normal text-muted">{lane.items.length} {lane.items.length === 1 ? 'item' : 'items'}</span>
									</button>
								</h3>
								{#if !shut}
									<div class="flex gap-2" transition:fold>
										{#each columns as col, ci (col.name)}
											<div
												class="drop-col {colClass} flex min-h-16 shrink-0 flex-col gap-1.5 rounded-md bg-sunken p-2 {drag && hover?.key === `${li}:${ci}` && !blocked(ci) ? 'col-hover' : ''} {blocked(ci) ? 'col-blocked' : ''}"
												aria-label={`${lane.name}, ${col.name}`}
												role="list"
												data-drop-key={`${li}:${ci}`}
												use:dndzone={zoneOpts(cols[li]?.[ci] ?? [], ci)}
												onconsider={(e) => consider(li, ci, e)}
												onfinalize={(e) => finalize(li, ci, e)}
												onmousedowncapture={grab}
												ontouchstartcapture={grab}
											>
												{#each cols[li]?.[ci] ?? [] as it, idx (it.id)}
													<div role="listitem" class="relative" data-card-id={it.id} animate:flip={{ duration: flipMs, easing: cubicOut }}>
														{#if it.isDndShadowItem}
															<div class="drop-placeholder" style:height={`${drag?.h ?? 64}px`}></div>
														{:else}
															{@render cardView(it, ci, idx, cols[li]?.[ci] ?? [])}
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
				<div
					bind:this={scroller}
					id="board-columns"
					class="relative flex min-h-0 flex-1 gap-2 pb-3 {boardScroll ? 'overflow-auto' : 'overflow-x-auto'}"
					data-scroll={layout.scroll}
					data-column-size={layout.columnSize}
				>
					{#each columns as col, ci (col.name)}
						{@const wip = wipState(counts[ci] ?? 0, col)}
						{#if shutCols.has(col.name)}
						<section class="flex w-10 shrink-0 flex-col items-center gap-2 rounded-md bg-sunken py-2 {boardScroll ? 'self-start' : ''}" aria-label={`${col.name}, collapsed, ${counts[ci]} items`} data-col-strip transition:fold={{ axis: 'x', duration: MOTION_MS.slow }}>
							<button class="icon-btn size-7" aria-label={`Expand ${col.name}`} aria-expanded="false" onclick={() => toggleCol(col.name)}><ChevronRight size={16} /></button>
							<span class="text-xs tabular-nums text-muted">{counts[ci]}</span>
							<span class="text-xs font-semibold tracking-wide text-muted uppercase [writing-mode:vertical-rl]">{col.name}</span>
						</section>
						{:else}
						<section
							class="drop-col group/col {colClass} relative flex flex-col rounded-md bg-sunken {boardScroll ? 'min-h-full self-start' : 'min-h-0'} {drag && hoverCi === ci && !blocked(ci) && overlay?.ci !== ci ? 'col-hover' : ''} {blocked(ci) ? 'col-blocked' : ''}"
							aria-labelledby={`col-${ci}`}
							data-drop-key={`0:${ci}`}
							transition:fold={{ axis: 'x', duration: MOTION_MS.slow }}
						>
							<header
								class="z-column-header flex h-10 shrink-0 items-center gap-2 rounded-t-md px-3 {boardScroll ? 'sticky top-0 bg-sunken' : ''} {wip === 'over' ? 'bg-wip-over-bg text-wip-over-text' : wip === 'under' ? 'bg-wip-under-bg text-wip-under-text' : 'text-muted'}"
							>
								<button class="col-act icon-btn -ml-2 size-6" aria-label={`Collapse ${col.name}`} title="Collapse column" aria-expanded="true" onclick={() => toggleCol(col.name)}><ChevronDown size={14} /></button>
								{#if renamingCol === col.name}
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="input h-7 min-w-0 flex-1 text-xs font-semibold uppercase"
										aria-label={`New name for ${col.name}`}
										bind:value={colName}
										autofocus
										maxlength="80"
										onkeydown={(e) => {
											e.stopPropagation();
											if (e.key === 'Enter') finishRename(true);
											else if (e.key === 'Escape') finishRename(false);
										}}
										onblur={() => renamingCol === col.name && finishRename(true)}
									/>
								{:else}
									<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
									<h2
										id={`col-${ci}`}
										class="min-w-0 truncate text-xs font-semibold tracking-wide uppercase"
										title={ctx.isAdmin ? `${col.name} (double-click to rename)` : col.name}
										ondblclick={() => startRename(col.name)}
									>
										{col.name}
										<span class="sr-only">, {counts[ci]} items{points[ci] != null ? `, ${points[ci]} points` : ''}{wip === 'over' ? `, over the limit of ${col.max}` : wip === 'under' ? `, under the minimum of ${col.min}` : ''}</span>
									</h2>
								{/if}
								<span class="text-xs tabular-nums" aria-hidden="true">{counts[ci]}</span>
								{#if points[ci] != null}<span class="shrink-0 whitespace-nowrap rounded-pill bg-btn-secondary px-1.5 text-xs tabular-nums" aria-hidden="true" data-col-points title="Story points">{points[ci]} pts</span>{/if}
								<span class="ml-auto flex shrink-0 items-center gap-1 text-xs whitespace-nowrap" aria-hidden="true">
									{#if wip === 'over'}<TriangleAlert size={12} />{counts[ci]} of max {col.max}
									{:else if wip === 'under'}<ArrowDownToLine size={12} />{counts[ci]} of min {col.min}
									{:else if col.min != null || col.max != null}{[col.min != null ? `min ${col.min}` : '', col.max != null ? `max ${col.max}` : ''].filter(Boolean).join(' · ')}{/if}
								</span>
								{#if ctx.isAdmin}
									<div class="col-act -mr-2">
										<Menu label={`${col.name} column actions`} triggerClass="icon-btn size-6" width="w-48" align="right">
											{#snippet trigger()}<Ellipsis size={14} />{/snippet}
											{#snippet children(close)}
												<button role="menuitem" class="menu-item w-full" onclick={() => { close(); startRename(col.name); }}>Rename</button>
												<button role="menuitem" class="menu-item w-full" onclick={() => { close(); openLimit(col); }}>Set limit…</button>
												<button role="menuitem" class="menu-item w-full" disabled={board.columns[0]?.name === col.name} onclick={() => { close(); writeBoard(moveColumn(board, col.name, -1), `${col.name} moved left`); }}>Move left</button>
												<button role="menuitem" class="menu-item w-full" disabled={board.columns.at(-1)?.name === col.name} onclick={() => { close(); writeBoard(moveColumn(board, col.name, 1), `${col.name} moved right`); }}>Move right</button>
												<a role="menuitem" class="menu-item" href={`/s/${ctx.key}/settings/board`}>Configure columns</a>
											{/snippet}
										</Menu>
									</div>
								{/if}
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
								class="flex min-h-16 flex-1 flex-col gap-1.5 px-2 pb-2 {boardScroll ? '' : 'overflow-y-auto'}"
								use:dndzone={zoneOpts(cols[0]?.[ci] ?? [], ci)}
								onconsider={(e) => consider(0, ci, e)}
								onfinalize={(e) => finalize(0, ci, e)}
								onmousedowncapture={grab}
								ontouchstartcapture={grab}
							>
								{#each cols[0]?.[ci] ?? [] as it, idx (it.id)}
									<div class="relative" data-card-id={it.id} animate:flip={{ duration: flipMs, easing: cubicOut }}>
										{#if it.isDndShadowItem}
											<div class="drop-placeholder" style:height={`${drag?.h ?? 64}px`}></div>
										{:else}
											{@render cardView(it, ci, idx, cols[0]?.[ci] ?? [])}
										{/if}
									</div>
								{/each}
							</div>
							{#if (cols[0]?.[ci] ?? []).length === 0 && !dragging && creatingIn !== ci}
								<p class="-mt-14 mb-2 mx-2 flex h-12 items-center justify-center rounded-sm border border-dashed border-line text-sm text-muted pointer-events-none">Drop work here</p>
							{/if}

							{#if ctx.canWrite}
								<div class="px-2 pb-2">
									{#if creatingIn === ci}
										<div in:fadeQuick><Composer label={`New item in ${col.name}`} types={composerTypes} {people} onsubmit={(d) => createIn(ci, d, null)} onclose={() => (creatingIn = null)} /></div>
									{:else}
										<button class="btn btn-subtle btn-sm reveal w-full justify-start text-muted {ci === 0 ? '' : 'opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100'}" onclick={() => { insertAt = null; creatingIn = ci; }}><Plus size={14} /> Create</button>
									{/if}
								</div>
							{/if}
						</section>
						{/if}
					{/each}
					{#if ctx.isAdmin}
						<div class="shrink-0 {boardScroll ? 'self-start' : ''}">
							<button class="icon-btn size-9 rounded-md bg-sunken" aria-label="Add a status column" title="Add a status column" onclick={() => (addColOpen = true)}><Plus size={16} /></button>
						</div>
					{/if}
				</div>
				<div class="flex justify-end pb-2">
					<BoardMinimap {scroller} columns={columns.map((c, i) => ({ name: c.name, count: counts[i] ?? 0 }))} />
				</div>
			{/if}
		</div>
		{#if insightsOpen && !ctx.itemsLoading}
			<div class="shrink-0 max-md:w-full" transition:fold={{ axis: 'auto', duration: MOTION_MS.slow }}><InsightsPanel {space} items={visible} sprint={scrum ? sprint : null} usePoints={featureOn(space.config, 'estimation')} daysOf={rawDays} loadingDays={daysLoading} onopen={openN} onclose={() => (insightsOpen = false)} /></div>
		{/if}

	</div>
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
	<ContextMenu
		x={cardMenu.x}
		y={cardMenu.y}
		label={cardMenu.parent ? `Parent ${cardMenu.parent.key} actions` : `${cardMenu.item.key} actions`}
		items={cardMenu.parent ? parentItems(cardMenu.item, cardMenu.parent) : cardItems(cardMenu.item)}
		onclose={() => (cardMenu = null)}
	/>
{/if}

{#if ctx.sid}
	<CardDialogs sid={ctx.sid} {space} items={ctx.items ?? []} bind:dialog />
{/if}

<Modal bind:open={limitOpen} title={`Limits for ${limitCol?.name ?? ''}`}>
	<form id="limit-form" class="grid grid-cols-2 gap-3" onsubmit={(e) => (e.preventDefault(), saveLimit())}>
		<label class="block"><span class="field-label">Minimum</span><input class="input tabular-nums" type="number" min="0" max="999" placeholder="None" bind:value={limitMin} /></label>
		<label class="block"><span class="field-label">Maximum</span><input class="input tabular-nums" type="number" min="0" max="999" placeholder="None" bind:value={limitMax} /></label>
		<p class="col-span-2 text-xs text-muted">The column header turns red above the maximum and amber below the minimum. Leave a box empty for no limit.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (limitOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="limit-form">Save limits</button>
	{/snippet}
</Modal>

<Modal bind:open={addColOpen} title="Add a status column">
	<form id="addcol-form" class="flex flex-col gap-3" onsubmit={addColumn}>
		<label class="block"><span class="field-label">Name</span><input class="input" bind:value={addColName} maxlength="60" placeholder="Ready for review" /></label>
		<label class="block"><span class="field-label">Category</span>
			<select class="input" bind:value={addColCat}>
				<option value="todo">To do</option>
				<option value="inprogress">In progress</option>
				<option value="done">Done</option>
			</select>
		</label>
		<p class="text-xs text-muted">Creates the status on the GitHub Project's Status field and a board column that shows it.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (addColOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="addcol-form" disabled={!addColName.trim() || addingCol}>{addingCol ? 'Adding…' : 'Add column'}</button>
	{/snippet}
</Modal>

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
	/* Column header actions fade in on hover and keyboard focus (row 197); always shown on touch screens. */
	.col-act {
		opacity: 0;
		transition: opacity 150ms ease-out;
	}
	:global(.group\/col:hover) .col-act,
	:global(.group\/col:focus-within) .col-act {
		opacity: 1;
	}
	@media (hover: none) {
		.col-act {
			opacity: 1;
		}
	}
	.insert-gap {
		transition: opacity 150ms ease-out;
	}
	/* Full screen (row 34): the board covers the top bar, sidebar and space header. */
	.board-full {
		position: fixed;
		inset: 0;
		z-index: calc(var(--ba-z-topbar) + 1);
		background: var(--ba-bg);
		padding: 12px 16px;
	}
	@media (prefers-reduced-motion: reduce) {
		.drop-col,
		.status-zone,
		.col-act,
		.insert-gap {
			transition: none;
		}
	}
</style>
