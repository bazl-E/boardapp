<!-- S06: backlog. Sprint containers, the backlog, drag to plan and rank, multi-select with a bulk bar. -->
<script lang="ts">
	import { featureOn } from '#lib/settings/tabs.js';
	import type { BatchOp, Item, Sprint } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { tick, untrack } from 'svelte';
	import { dndzone, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import { DragHold, indexAtY } from '#lib/board/dragHold.js';
	import { flip } from 'svelte/animate';
	import { fadeQuick, fold, MOTION_MS } from '#lib/ui/motion.js';
	import { cubicOut } from 'svelte/easing';
	import { SvelteSet } from 'svelte/reactivity';
	import { DRAG_MS, PIN_MS, addPin, applyPins, hitContainer, prefersReducedMotion, trackPointer, type Pin } from '#lib/board/drag.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { liveSearch } from '#lib/liveUrl.js';
	import { api } from '#lib/api.js';
	import { addDays, afterItemIdFor, byPosition, fmtDate, sprintEnd, todayIso } from '#lib/board.js';
	import { decodeFilter } from '#lib/filterUrl.js';
	import { applyFilter } from '#lib/filters/apply.js';
	import FilterBar from '#lib/filters/FilterBar.svelte';
	import Row from '#lib/backlog/Row.svelte';
	import KanbanBacklog from '#lib/backlog/KanbanBacklog.svelte';
	import { kanbanSplit } from '#lib/board/kanban.js';
	import BulkBar from '#lib/backlog/BulkBar.svelte';
	import ContextMenu, { type CtxItem } from '#lib/board/ContextMenu.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { ROW_FIELDS, commitmentDelta, epicDrop, loadBacklogView, saveBacklogView, sendToOps, stepRank, typeBreakdown, visibleSprints, workload, type BacklogView, type EditField, type RowField } from '#lib/backlog/bulk.js';
	import SplitDialog from '#lib/item/SplitDialog.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import { patchItem } from '#lib/item/actions.js';
	import { isFlagged, type ItemDetail } from '@boardapp/shared';
	import { runBatch } from '#lib/batch.js';
	import { encodeFilter, toggleIn } from '#lib/filterUrl.js';
	import { toast } from '#lib/toast.svelte.js';
	import ItemPanel from '#lib/item/ItemPanel.svelte';
	import { stepItem } from '#lib/item/jk.js';
	import { focusEstimate, stepList, viewKey, type ViewKey } from '#lib/board/keys.js';
	import SprintDialog from '#lib/sprint/SprintDialog.svelte';
	import CompleteSprintDialog from '#lib/sprint/CompleteSprintDialog.svelte';
	import { afterSprintChange } from '#lib/sprint/refresh.js';
	import { sprintDaysLeft } from '#lib/sprint/daysLeft.js';
	import { completedSprints, moveFuture, scopeChangeWarning, sortOpenSprints } from '#lib/sprint/order.js';
	import Menu from '#lib/ui/Menu.svelte';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { positionBetween } from '#lib/item/actions.js';
	import { optimisticItem } from '#lib/optimistic.js';
	import { newRequestId, qk, replaceItem } from '#lib/queries.js';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { toastError } from '#lib/toast.svelte.js';
	import { ChevronDown, ChevronRight, Ellipsis, Plus, Settings2, TrendingUp } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const me = $derived(ui.me?.user.login);
	const kb = $derived(kanbanSplit(space.config.boards[0]!));
	const filter = $derived(decodeFilter(page.url.searchParams));
	// The items the lists are built from. While a pointer is down on a row (a drag may be starting or running), refetches
	// and live hints are queued in `hold` instead, so the drag library's lists stay put, and applied after the drop.
	const hold = new DragHold<Item>();
	let holding = $state(false);
	let shown = $state.raw<Item[] | undefined>(untrack(() => ctx.items));
	$effect(() => {
		const cur = ctx.items;
		if (untrack(() => holding)) hold.offerAll(cur ?? []);
		else shown = cur;
	});
	function beginHold() {
		if (holding) return;
		hold.begin();
		holding = true;
		// A press that never became a drag (a click) ends the hold on release; a drag ends it after its drop.
		const up = () => setTimeout(() => !dragging && endHold(), 0);
		window.addEventListener('mouseup', up, { once: true, capture: true });
		window.addEventListener('touchend', up, { once: true, capture: true });
	}
	function endHold() {
		if (!holding) return;
		holding = false;
		const q = hold.end(shown ?? []);
		if (q) shown = q;
	}
	const scope = $derived((shown ?? []).filter((i) => i.type !== 'Epic' && i.type !== 'Subtask'));
	const visible = $derived(applyFilter(scope, filter, space, me));
	const epics = $derived(new Map((shown ?? []).filter((i) => i.type === 'Epic').map((e) => [e.id, e])));
	const sprints = $derived(sortOpenSprints(space.sprints, space.config.sprints));
	const completed = $derived(completedSprints(space.sprints, space.config.sprints));
	let showCompleted = $state(false);
	// With parallel sprints (inventory 58) another sprint can start while one is active.
	const hasActive = $derived(!space.config.boards[0]?.parallelSprints && sprints.some((s) => s.state === 'active'));
	/* view settings, panels and insights (remembered in this browser, loaded below) */
	let view = $state<BacklogView>({ hidden: [], epicPanel: false, versionPanel: false, insights: false, emptySprints: true, density: 'comfortable' });
	// View settings (row 173): future sprints with no work can be hidden.
	const shownSprints = $derived(visibleSprints(sprints, (id) => scope.filter((i) => i.sprintId === id).length, view.emptySprints));
	const containers = $derived([...shownSprints.map((s) => ({ id: s.id, sprint: s as Sprint | undefined })), { id: 'backlog', sprint: undefined as Sprint | undefined }]);

	type DItem = Item & { isDndShadowItem?: boolean };
	let lists = $state.raw<Record<string, DItem[]>>({});
	let dragging = $state(false);
	function compute(): Record<string, DItem[]> {
		const out: Record<string, DItem[]> = {};
		for (const c of containers) out[c.id] = [];
		const ids = new Set(sprints.map((s) => s.id));
		for (const it of [...visible].sort(byPosition)) {
			const k = it.sprintId && ids.has(it.sprintId) ? it.sprintId : it.sprintId ? null : 'backlog';
			if (k && out[k]) out[k].push(it);
		}
		return out;
	}
	// A drop stays where it was dropped until the server's order has landed (see #lib/board/drag).
	let pins = $state.raw<Pin[]>([]);
	$effect(() => {
		const next = applyPins(compute(), pins);
		if (!dragging) lists = next;
	});
	// Calm drags: only the sprint or backlog under the pointer lights up; reduced motion turns animations off.
	const motion = !prefersReducedMotion();
	const flipMs = motion ? DRAG_MS : 0;
	let hoverBox = $state<string | null>(null);
	let pointerY: number | null = null;
	let stopTrack: (() => void) | undefined;
	const lift = (el?: HTMLElement) => el?.classList.add('drag-lift');
	// Re-run svelte-dnd-action's setup after new rows render (it wires listeners on existing children only).
	let rendered = $state(0);
	$effect(() => {
		void lists;
		tick().then(() => rendered++);
	});
	// Estimation: story points, or item counts when the board estimates by count (inventory 17).
	const byCount = $derived(space.config.boards[0]?.estimation === 'count' || !featureOn(space.config, 'estimation'));
	const totals = (sprintId: string | null) => {
		const all = scope.filter((i) => (sprintId ? i.sprintId === sprintId : !i.sprintId));
		// Jira's sprint header shows story points per status category: to do, in progress, done.
		const cat = (i: Item) => space.statuses.find((s) => s.id === i.statusId)?.category ?? 'todo';
		const pts = (c: string) => all.filter((i) => cat(i) === c).reduce((n, i) => n + (byCount ? 1 : (i.points ?? 0)), 0);
		return {
			count: all.length,
			points: all.reduce((n, i) => n + (i.points ?? 0), 0),
			done: all.filter((i) => i.state === 'CLOSED').length,
			byCat: { todo: pts('todo'), inprogress: pts('inprogress'), done: pts('done') }
		};
	};

	/* selection */
	const selected = new SvelteSet<string>();
	let anchor: string | null = null;
	const flat = $derived(containers.flatMap((c) => lists[c.id] ?? []));
	const selectedN = $derived(page.url.searchParams.get('item'));
	const panelItem = $derived(selectedN ? (ctx.items ?? []).find((i) => String(i.number) === selectedN) : undefined);

	function onRow(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey) {
			e.preventDefault();
			if (selected.has(it.id)) selected.delete(it.id);
			else selected.add(it.id);
			anchor = it.id;
			return;
		}
		if (e.shiftKey) {
			e.preventDefault();
			const a = flat.findIndex((x) => x.id === (anchor ?? it.id));
			const b = flat.findIndex((x) => x.id === it.id);
			const [lo, hi] = a < b ? [a, b] : [b, a];
			for (const x of flat.slice(lo, hi + 1)) selected.add(x.id);
			return;
		}
		if (e.button !== 0) return;
		e.preventDefault();
		selected.clear();
		anchor = it.id;
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
	function closePanel() {
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { reset: false });
	}

	/* drag and drop */
	function consider(cid: string, e: CustomEvent<DndEvent<DItem>>) {
		if (!stopTrack)
			stopTrack = trackPointer((x, y) => {
				pointerY = y;
				hoverBox = hitContainer(x, y)?.key ?? null;
			});
		beginHold();
		dragging = true;
		lists = { ...lists, [cid]: e.detail.items };
	}
	/** Inventory 57: warn when work joins a sprint that has already started. */
	function warnScope(ids: string[], target: string | null) {
		const w = scopeChangeWarning(space.sprints, ctx.items ?? [], ids, target);
		if (w) toast(w, 'info', undefined, 8000);
	}
	/**
	 * The drag library looks for the zone under the dragged row every 200 ms and only after it moved 10 px, so a row
	 * released near a zone's edge can be reported as dropped outside every zone although the pointer (and the
	 * highlight) is on a sprint. The pointer wins: the row goes into the zone under it, at the pointer's height.
	 */
	function dropUnderPointer(item: DItem | undefined, target: string): DItem[] | null {
		const id = item?.id;
		const zone = document.querySelector<HTMLElement>(`[data-drop-key="${CSS.escape(target)}"]`);
		if (!item || !zone || pointerY === null) return null;
		const others = (lists[target] ?? []).filter((x) => x.id !== id && !x.isDndShadowItem);
		const centers = others.map((x) => {
			const r = zone.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(x.id)}"]`)?.getBoundingClientRect();
			return r ? r.top + r.height / 2 : Number.NEGATIVE_INFINITY;
		});
		const at = indexAtY(centers, pointerY);
		return [...others.slice(0, at), item, ...others.slice(at)];
	}
	function finalize(zoneId: string, e: CustomEvent<DndEvent<DItem>>) {
		let cid = zoneId;
		let list = e.detail.items;
		const target = hoverBox;
		const id = e.detail.info.id;
		const rescue =
			e.detail.info.trigger === TRIGGERS.DROPPED_OUTSIDE_OF_ANY && target && target !== cid && target in lists ? dropUnderPointer(list.find((x) => x.id === id && !x.isDndShadowItem), target) : null;
		if (rescue) {
			lists = { ...lists, [cid]: list.filter((x) => x.id !== id), [target!]: rescue };
			cid = target!;
			list = rescue;
		} else lists = { ...lists, [cid]: list };
		setTimeout(() => {
			dragging = false;
			stopTrack?.();
			stopTrack = undefined;
			hoverBox = null;
			pointerY = null;
			endHold();
		}, 0);
		// Dropped on an epic in the epic panel: set the parent (of every selected row when the row is selected).
		if (target?.startsWith('epic:')) {
			if (!dropDone.has(id)) {
				dropDone.add(id);
				setTimeout(() => dropDone.delete(id), 500);
				void setParentOf(selected.has(id) ? [...selected] : [id], target.slice(5));
			}
			return;
		}
		if (!list.some((x) => x.id === id)) return;
		const item = (ctx.items ?? []).find((x) => x.id === id);
		if (!item || !ctx.sid) return;
		const sprintId = cid === 'backlog' ? null : cid;
		const idx = list.findIndex((x) => x.id === id);
		const after = afterItemIdFor(list, id);
		const before = compute()[cid] ?? [];
		const wasAfter = before.some((x) => x.id === id) ? afterItemIdFor(before, id) : undefined;
		// Several selected rows: the others follow the dragged one, in their current order (inventory 4).
		if (selected.has(id) && selected.size > 1) {
			void moveSelected(id, sprintId, after);
			return;
		}
		if (sprintId === item.sprintId && wasAfter === after) return;
		warnScope([id], sprintId);
		const position = positionBetween(list[idx - 1], list[idx + 1]);
		const sid = ctx.sid;
		pins = addPin(pins, { id, box: cid, afterId: after });
		setTimeout(() => (pins = pins.filter((p) => p.until >= Date.now())), PIN_MS + 50);
		optimisticItem<Item, void>(
			qc,
			qk.items(sid),
			id,
			(x) => ({ ...x, sprintId, position }),
			async () => {
				let r: Item | undefined;
				if (sprintId !== item.sprintId) r = await api('PATCH /items/:iid/fields', { params: { iid: id }, body: { sid, field: 'sprint', value: sprintId } });
				if (wasAfter !== after) r = await api('POST /items/:iid/rank', { params: { iid: id }, body: { sid, afterItemId: after } });
				if (r) qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, r!));
			},
			{ onError: (err) => toastError(err, `Could not move ${item.key}`) }
		);
	}

	const dropDone = new Set<string>();
	async function moveSelected(lead: string, sprintId: string | null, after: string | null) {
		const sid = ctx.sid;
		if (!sid) return;
		const order = flat.map((x) => x.id).filter((x) => selected.has(x) && x !== lead);
		const ids = [lead, ...order];
		const byId = new Map((ctx.items ?? []).map((x) => [x.id, x]));
		const ops: BatchOp[] = [];
		let prev = after;
		for (const x of ids) {
			if ((byId.get(x)?.sprintId ?? null) !== sprintId) ops.push({ op: 'field', itemId: x, write: { field: 'sprint', value: sprintId } });
			ops.push({ op: 'rank', itemId: x, afterItemId: prev });
			prev = x;
		}
		warnScope(ids, sprintId);
		try {
			const r = await runBatch(sid, ops, () => {});
			toast(r.failed ? `Moved ${ids.length - r.failed} of ${ids.length} items` : `Moved ${ids.length} items`, r.failed ? 'error' : 'success');
			selected.clear();
		} catch (err) {
			toastError(err, 'Could not move the items');
		} finally {
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
		}
	}
	async function setParentOf(ids: string[], epicId: string) {
		const sid = ctx.sid;
		if (!sid) return;
		const epic = epics.get(epicId);
		let failed = 0;
		for (const id of ids) {
			const it = (ctx.items ?? []).find((x) => x.id === id);
			if (!it || it.parentId === epicId) continue;
			try {
				if (it.parentId) await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: id }, query: { sid } });
				await api('POST /items/:iid/children', { params: { iid: epicId }, body: { sid, childId: id } });
				qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === id ? { ...x, parentId: epicId } : x)));
			} catch {
				failed++;
			}
		}
		toast(failed ? `${failed} could not be added to ${epic?.key ?? 'the epic'}` : `Added to ${epic?.title ?? 'the epic'}`, failed ? 'error' : 'success');
	}

	/* sprints */
	let dialog = $state<{ mode: 'start' | 'edit'; sprint: Sprint } | null>(null);
	let dialogOpen = $state(false);
	let completing = $state<Sprint | null>(null);
	let completeOpen = $state(false);
	const collapsed = new SvelteSet<string>();
	async function createSprint() {
		if (!ctx.sid) return;
		const last = [...space.sprints].sort((a, b) => a.startDate.localeCompare(b.startDate)).at(-1);
		const start = last ? addDays(sprintEnd(last), 1) : todayIso();
		try {
			const sprint = await api('POST /spaces/:sid/sprints', { params: { sid: ctx.sid }, body: { name: `${space.key} Sprint ${space.sprints.length + 1}`, start, duration: 14 } });
			await afterSprintChange(qc, ctx.sid, { sprint });
		} catch (e) {
			toastError(e, 'Could not create the sprint');
		}
	}
	async function deleteSprint(s: Sprint) {
		if (!ctx.sid) return;
		const ok = await confirmDialog({
			title: `Delete ${s.title}?`,
			message: 'Its work items go back to the backlog.',
			confirmLabel: 'Delete sprint',
			tone: 'danger'
		});
		if (!ok) return;
		try {
			await api('DELETE /spaces/:sid/sprints/:spid', { params: { sid: ctx.sid, spid: s.id } });
			await afterSprintChange(qc, ctx.sid, { removedId: s.id });
		} catch (e) {
			toastError(e, 'Could not delete the sprint');
		}
	}

	/* inventory 56: reorder future sprints, reopen or delete a completed one (our config only; GitHub iterations stay) */
	async function sprintMeta(s: Sprint, body: { state?: 'active'; order?: number; hidden?: boolean }, fail: string) {
		if (!ctx.sid) return false;
		try {
			const sprint = await api('PATCH /spaces/:sid/sprints/:spid', { params: { sid: ctx.sid, spid: s.id }, body });
			await afterSprintChange(qc, ctx.sid, { sprint });
			return true;
		} catch (e) {
			toastError(e, fail);
			return false;
		}
	}
	async function moveSprint(s: Sprint, dir: -1 | 1) {
		for (const u of moveFuture(sprints, s.id, dir, space.config.sprints)) {
			const sp = space.sprints.find((x) => x.id === u.id);
			if (sp && !(await sprintMeta(sp, { order: u.order }, `Could not move ${s.title}`))) return;
		}
	}
	async function reopenSprint(s: Sprint) {
		if (await sprintMeta(s, { state: 'active' }, `Could not reopen ${s.title}`)) toast(`${s.title} is active again`, 'success');
	}
	async function hideSprint(s: Sprint) {
		const ok = await confirmDialog({
			title: `Delete ${s.title} from the app?`,
			message: 'Its work items and the GitHub iteration stay.',
			confirmLabel: 'Delete sprint',
			tone: 'danger'
		});
		if (!ok) return;
		if (await sprintMeta(s, { hidden: true }, `Could not delete ${s.title}`)) toast(`${s.title} deleted`);
	}
	const futureIds = $derived(sprints.filter((s) => s.state === 'future').map((s) => s.id));

	/* inline create */
	let creatingIn = $state<string | null>(null);
	let newTitle = $state('');
	async function inlineCreate(cid: string) {
		const title = newTitle.trim();
		if (!title || !ctx.sid) return;
		newTitle = '';
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid: ctx.sid },
				body: {
					repo: space.config.defaultRepo || space.repos[0]!.id,
					type: 'Story',
					title,
					fields: cid === 'backlog' ? [] : [{ field: 'sprint', value: cid }],
					clientRequestId: newRequestId()
				}
			});
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, item));
			// Inventory 55: with a row selected in this list, the new item lands right under it.
			const under = selected.size === 1 ? [...selected][0] : panelItem?.id;
			if (under && (lists[cid] ?? []).some((x) => x.id === under)) {
				const ranked = await api('POST /items/:iid/rank', { params: { iid: item.id }, body: { sid: ctx.sid, afterItemId: under } });
				qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, ranked));
				await qc.invalidateQueries({ queryKey: qk.items(ctx.sid) });
			}
		} catch (e) {
			toastError(e, 'Could not create the item');
			newTitle = title;
		}
	}

	/* Inventory 54: drag the divider above the backlog down to move its top items into the sprint above. */
	const lastSprint = $derived(sprints.at(-1));
	let dividerN = $state(0);
	let dividerDrag = $state(false);
	function dividerCount(y: number): number {
		const rows = [...document.querySelectorAll<HTMLElement>('[data-drop-key="backlog"] [data-row-id]')];
		return rows.filter((r) => {
			const b = r.getBoundingClientRect();
			return b.top + b.height / 2 < y;
		}).length;
	}
	function dividerDown(e: PointerEvent) {
		if (!ctx.canWrite || !lastSprint) return;
		e.preventDefault();
		dividerDrag = true;
		dividerN = 0;
		const move = (ev: PointerEvent) => (dividerN = dividerCount(ev.clientY));
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			dividerDrag = false;
			void applyDivider();
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
	}
	function dividerKey(e: KeyboardEvent) {
		const max = (lists.backlog ?? []).length;
		if (e.key === 'ArrowDown') (e.preventDefault(), (dividerN = Math.min(max, dividerN + 1)));
		else if (e.key === 'ArrowUp') (e.preventDefault(), (dividerN = Math.max(0, dividerN - 1)));
		else if (e.key === 'Enter') (e.preventDefault(), void applyDivider());
		else if (e.key === 'Escape') dividerN = 0;
	}
	async function applyDivider() {
		const n = dividerN;
		dividerN = 0;
		const sp = lastSprint;
		const sid = ctx.sid;
		if (!n || !sp || !sid) return;
		const top = (lists.backlog ?? []).filter((x) => !x.isDndShadowItem).slice(0, n);
		const inSprint = (lists[sp.id] ?? []).filter((x) => !x.isDndShadowItem);
		let prev: string | null = inSprint.at(-1)?.id ?? null;
		const ops: BatchOp[] = [];
		for (const it of top) {
			ops.push({ op: 'field', itemId: it.id, write: { field: 'sprint', value: sp.id } });
			ops.push({ op: 'rank', itemId: it.id, afterItemId: prev });
			prev = it.id;
		}
		warnScope(top.map((x) => x.id), sp.id);
		try {
			const r = await runBatch(sid, ops, () => {});
			toast(r.failed ? `Moved ${top.length - r.failed} of ${top.length} items` : `Moved ${top.length} ${top.length === 1 ? 'item' : 'items'} into ${sp.title}`, r.failed ? 'error' : 'success');
		} catch (err) {
			toastError(err, 'Could not move the items');
		} finally {
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
		}
	}

	/* view settings, panels and insights (remembered in this browser) */
	$effect(() => {
		view = loadBacklogView();
	});
	function setView(p: Partial<BacklogView>) {
		view = { ...view, ...p };
		saveBacklogView(view);
	}
	const ROW_LABEL: Record<RowField, string> = { type: 'Work type', epic: 'Epic', labels: 'Labels', status: 'Status', estimate: 'Estimate', priority: 'Priority', assignee: 'Assignee' };
	const people = $derived([...new Map(scope.flatMap((i) => i.assignees).map((a) => [a.login, a])).values()]);
	const epicList = $derived([...epics.values()].sort(byPosition));
	const versions = $derived([...new Set(scope.map((i) => i.milestone).filter((m): m is string => !!m))].sort());
	function setFilter(p: Partial<typeof filter>) {
		const sp = new URLSearchParams(liveSearch(page.url));
		encodeFilter({ ...decodeFilter(sp), ...p }, sp);
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { replace: true, reset: false });
	}
	const focusSprint = $derived(sprints.find((s) => s.state === 'active') ?? sprints[0]);
	const focusItems = $derived(focusSprint ? scope.filter((i) => i.sprintId === focusSprint.id) : []);
	const loads = $derived(workload(focusItems, byCount));
	// Insights (row 172): commitment kept when the sprint started against now, and the work type mix.
	const commit = $derived(focusSprint ? commitmentDelta(focusSprint.committed, { points: focusItems.reduce((n, i) => n + (i.points ?? 0), 0), count: focusItems.length }, byCount) : null);
	const types = $derived(typeBreakdown(focusItems));

	/* epic panel: drag (or Alt+Up/Down) to reorder epics by rank (row 174) */
	let dragEpic = $state<string | null>(null);
	let overEpic = $state<string | null>(null);
	async function rankEpic(dragged: string, target: string) {
		const sid = ctx.sid;
		const r = epicDrop(epicList.map((e) => e.id), dragged, target);
		const ep = epics.get(dragged);
		if (!sid || !r || !ep) return;
		const prev = r.afterItemId ? epics.get(r.afterItemId) : undefined;
		const next = epics.get(r.order[r.order.indexOf(dragged) + 1] ?? '');
		qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === dragged ? { ...x, position: positionBetween(prev, next) } : x)));
		try {
			await api('POST /items/:iid/rank', { params: { iid: dragged }, body: { sid, afterItemId: r.afterItemId } });
			toast(`${ep.key} moved`, 'success');
		} catch (e) {
			toastError(e, `Could not move ${ep.key}`);
		} finally {
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
		}
	}
	function epicKey(e: KeyboardEvent, id: string) {
		if (!ctx.canWrite || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
		e.preventDefault();
		const i = epicList.findIndex((x) => x.id === id);
		const t = epicList[i + (e.key === 'ArrowUp' ? -1 : 1)];
		if (t) void rankEpic(id, t.id).then(() => tick()).then(() => document.querySelector<HTMLElement>(`[data-drop-key="epic:${id}"]`)?.focus());
	}

	/* epic panel: create an epic */
	let newEpic = $state('');
	async function createEpic() {
		const title = newEpic.trim();
		if (!title || !ctx.sid) return;
		newEpic = '';
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid: ctx.sid },
				body: { repo: space.config.defaultRepo || space.repos[0]!.id, type: 'Epic', title, fields: [], clientRequestId: newRequestId() }
			});
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, item));
		} catch (e) {
			toastError(e, 'Could not create the epic');
		}
	}

	/* select all in a sprint or the backlog */
	function selectAll(cid: string, on: boolean) {
		for (const it of lists[cid] ?? []) {
			if (on) selected.add(it.id);
			else selected.delete(it.id);
		}
	}

	/* inline edit (inventory 8) */
	let editing = $state<{ id: string; field: EditField } | null>(null);
	async function saveEdit(it: Item, field: EditField, value: string | number | null) {
		editing = null;
		const sid = ctx.sid;
		if (!sid) return;
		try {
			let r: Item | undefined;
			if (field === 'title') r = await api('PATCH /items/:iid', { params: { iid: it.id }, body: { sid, title: String(value) } });
			else if (field === 'assignee') r = await api('PATCH /items/:iid', { params: { iid: it.id }, body: { sid, assignees: value ? [String(value)] : [] } });
			else if (field === 'priority') r = await api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'priority', value: value as string | null } });
			else if (field === 'points') r = await api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'points', value: value as number | null } });
			else {
				if (it.parentId === value) return;
				if (it.parentId) await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: it.id }, query: { sid } });
				if (value) await api('POST /items/:iid/children', { params: { iid: String(value) }, body: { sid, childId: it.id } });
				qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === it.id ? { ...x, parentId: (value as string | null) ?? null } : x)));
			}
			if (r) qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, { ...r!, position: it.position }));
		} catch (e) {
			toastError(e, `Could not change ${it.key}`);
		}
	}

	/* right-click menu (inventory 42) */
	let menu = $state<{ x: number; y: number; item: Item } | null>(null);
	async function sendOne(it: Item, where: 'top' | 'bottom') {
		if (!ctx.sid) return;
		try {
			await runBatch(ctx.sid, sendToOps(scope, new Set([it.id]), where), () => {});
			await qc.invalidateQueries({ queryKey: qk.items(ctx.sid) });
			toast(`${it.key} sent to the ${where}`, 'success');
		} catch (e) {
			toastError(e, `Could not move ${it.key}`);
		}
	}
	async function moveOne(it: Item, sprintId: string | null) {
		if (!ctx.sid) return;
		try {
			const r = await api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid: ctx.sid, field: 'sprint', value: sprintId } });
			warnScope([it.id], sprintId);
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, { ...r, position: it.position }));
		} catch (e) {
			toastError(e, `Could not move ${it.key}`);
		}
	}
	/* row menu extras (rows 158, 159): move one place, copy key, flag, split, delete */
	const listOf = (it: Item) => (lists[it.sprintId && lists[it.sprintId] ? it.sprintId : 'backlog'] ?? []).filter((x) => !x.isDndShadowItem);
	async function stepOne(it: Item, dir: -1 | 1) {
		const step = stepRank(listOf(it), it.id, dir);
		const sid = ctx.sid;
		if (!step || !sid) return;
		try {
			const r = await api('POST /items/:iid/rank', { params: { iid: it.id }, body: { sid, afterItemId: step.afterItemId } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, r));
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
			toast(`${it.key} moved ${dir < 0 ? 'up' : 'down'}`, 'success');
		} catch (e) {
			toastError(e, `Could not move ${it.key}`);
		}
	}
	async function flagOne(it: Item) {
		if (!ctx.sid) return;
		const on = isFlagged(it);
		const names = it.labels.map((l) => l.name);
		await patchItem(qc, ctx.sid, it, { labels: on ? names.filter((n) => n !== 'flagged') : [...names, 'flagged'] }, { labels: on ? it.labels.filter((l) => l.name !== 'flagged') : [...it.labels, { name: 'flagged', color: 'd73a4a' }], flagged: !on });
	}
	async function deleteOne(it: Item) {
		const sid = ctx.sid;
		if (!sid) return;
		const ok = await confirmDialog({ title: `Delete ${it.key}?`, message: 'The issue is deleted on GitHub for good. This cannot be undone.', confirmLabel: 'Delete', tone: 'danger' });
		if (!ok) return;
		try {
			await api('DELETE /items/:iid', { params: { iid: it.id }, query: { sid } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it.id));
			toast(`${it.key} deleted`, 'success');
		} catch (e) {
			toastError(e, `Could not delete ${it.key}`);
		}
	}
	let splitting = $state<(Item & Partial<Pick<ItemDetail, 'body'>>) | null>(null);
	let splitOpen = $state(false);
	async function splitOne(it: Item) {
		const sid = ctx.sid;
		if (!sid) return;
		try {
			const d = await qc.fetchQuery({ queryKey: qk.item(it.id), queryFn: () => api('GET /items/:iid', { params: { iid: it.id }, query: { sid } }) });
			splitting = { ...it, body: d.body };
			splitOpen = true;
		} catch (e) {
			toastError(e, `Could not open ${it.key}`);
		}
	}
	function menuItems(it: Item): CtxItem[] {
		const edit = (field: EditField) => () => (editing = { id: it.id, field });
		const w = ctx.canWrite;
		const list = listOf(it);
		const at = list.findIndex((x) => x.id === it.id);
		return [
			{ label: 'Open', onclick: () => goto(`/s/${ctx.key}/item/${it.number}`) },
			{ label: 'Copy link', onclick: () => navigator.clipboard?.writeText(`${location.origin}/browse/${it.key}`).then(() => toast('Link copied')).catch(() => {}) },
			{ label: 'Copy key', onclick: () => navigator.clipboard?.writeText(it.key).then(() => toast(`${it.key} copied`)).catch(() => {}) },
			{ label: isFlagged(it) ? 'Remove flag' : 'Add flag', onclick: () => flagOne(it), disabled: !w },
			{ label: 'Move up', onclick: () => stepOne(it, -1), disabled: !w || at <= 0, separator: true },
			{ label: 'Move down', onclick: () => stepOne(it, 1), disabled: !w || at < 0 || at >= list.length - 1 },
			{ label: 'Edit summary', onclick: edit('title'), disabled: !w, separator: true },
			{ label: 'Change assignee', onclick: edit('assignee'), disabled: !w },
			{ label: 'Change priority', onclick: edit('priority'), disabled: !w },
			{ label: 'Change parent', onclick: edit('parent'), disabled: !w },
			...(featureOn(space.config, 'estimation') ? [{ label: 'Change estimate', onclick: edit('points'), disabled: !w }] : []),
			{ label: 'Send to top', onclick: () => sendOne(it, 'top'), disabled: !w, separator: true },
			{ label: 'Send to bottom', onclick: () => sendOne(it, 'bottom'), disabled: !w },
			...sprints.filter((sp) => sp.id !== it.sprintId).map((sp) => ({ label: `Move to ${sp.title}`, onclick: () => moveOne(it, sp.id), disabled: !w })),
			...(it.sprintId ? [{ label: 'Move to backlog', onclick: () => moveOne(it, null), disabled: !w }] : []),
			{ label: 'Split…', onclick: () => splitOne(it), disabled: !w, separator: true },
			...(ctx.isAdmin ? [{ label: 'Delete', onclick: () => deleteOne(it), danger: true }] : [])
		];
	}

	function openIt(it: Item) {
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && selected.size && !panelItem) selected.clear();
		const next = stepItem(e, flat, panelItem);
		if (next) return openIt(next);
		// o, e, n, p (inventory 32): open, edit the estimate, first item of the next or previous sprint.
		const k = viewKey(e);
		if (!k) return;
		// The open item view has its own letter keys (p = priority): let it go first and skip keys it handled.
		setTimeout(() => !e.defaultPrevented && runViewKey(e, k));
	}
	function runViewKey(e: KeyboardEvent, k: ViewKey) {
		if (k === 'o' && panelItem) {
			e.preventDefault();
			goto(`/s/${ctx.key}/item/${panelItem.number}`);
		} else if (k === 'e' && panelItem && ctx.canWrite) {
			e.preventDefault();
			focusEstimate(panelItem.id);
		} else if (k === 'n' || k === 'p') {
			const it = stepList(containers.map((c) => (lists[c.id] ?? []).filter((x) => !x.isDndShadowItem)), panelItem?.id, k === 'n' ? 1 : -1);
			if (it) {
				e.preventDefault();
				openIt(it);
			}
		}
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head><title>Backlog · {space.name} · boardapp</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col overflow-auto px-4 pt-3 pb-24 max-sm:px-2">
	<h1 class="text-xl">Backlog</h1>
	<div class="flex flex-wrap items-start gap-2">
		<div class="min-w-0 flex-1">
			<FilterBar {space} items={scope} shown={visible.length} showSprints>
				{#snippet lead()}
					<Menu label="Version" triggerClass="btn btn-sm {filter.versions?.length ? 'bg-selected text-link' : 'btn-subtle'}" width="w-56">
						{#snippet trigger()}Version{filter.versions?.length ? ` (${filter.versions.length})` : ''} <ChevronDown size={14} />{/snippet}
						{#snippet children()}
							{#each versions as v (v)}
								<label class="menu-item cursor-pointer"><input type="checkbox" checked={filter.versions?.includes(v) ?? false} onchange={() => setFilter({ versions: toggleIn(filter.versions, v) })} />{v}</label>
							{/each}
							<label class="menu-item cursor-pointer"><input type="checkbox" checked={filter.versions?.includes('none') ?? false} onchange={() => setFilter({ versions: toggleIn(filter.versions, 'none') })} />No version</label>
						{/snippet}
					</Menu>
					<Menu label="Epic" triggerClass="btn btn-sm {filter.parents?.length ? 'bg-selected text-link' : 'btn-subtle'}" width="w-64">
						{#snippet trigger()}Epic{filter.parents?.length ? ` (${filter.parents.length})` : ''} <ChevronDown size={14} />{/snippet}
						{#snippet children()}
							{#each epicList as e (e.id)}
								<label class="menu-item cursor-pointer"><input type="checkbox" checked={filter.parents?.includes(e.id) ?? false} onchange={() => setFilter({ parents: toggleIn(filter.parents, e.id) })} /><span class="truncate">{e.key} {e.title}</span></label>
							{/each}
							<label class="menu-item cursor-pointer"><input type="checkbox" checked={filter.parents?.includes('none') ?? false} onchange={() => setFilter({ parents: toggleIn(filter.parents, 'none') })} />No epic</label>
						{/snippet}
					</Menu>
				{/snippet}
			</FilterBar>
		</div>
		<div class="mt-2 flex shrink-0 items-center gap-1">
			<button class="btn btn-sm {view.insights ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={view.insights} onclick={() => setView({ insights: !view.insights })}><TrendingUp size={14} /> Insights</button>
			<Menu label="View settings" align="right" triggerClass="icon-btn size-8" width="w-56">
				{#snippet trigger()}<Settings2 size={16} />{/snippet}
				{#snippet children()}
					<div class="px-3 pt-1 text-xs font-semibold text-muted">Fields on rows</div>
					{#each ROW_FIELDS as rf (rf)}
						<label class="menu-item cursor-pointer"><input type="checkbox" checked={!view.hidden.includes(rf)} onchange={() => setView({ hidden: view.hidden.includes(rf) ? view.hidden.filter((x) => x !== rf) : [...view.hidden, rf] })} />{ROW_LABEL[rf]}</label>
					{/each}
					<div class="px-3 pt-2 text-xs font-semibold text-muted">Panels</div>
					<label class="menu-item cursor-pointer"><input type="checkbox" checked={view.epicPanel} onchange={() => setView({ epicPanel: !view.epicPanel })} />Epic panel</label>
					<label class="menu-item cursor-pointer"><input type="checkbox" checked={view.versionPanel} onchange={() => setView({ versionPanel: !view.versionPanel })} />Version panel</label>
					<div class="px-3 pt-2 text-xs font-semibold text-muted">Sprints</div>
					<label class="menu-item cursor-pointer"><input type="checkbox" checked={view.emptySprints} onchange={() => setView({ emptySprints: !view.emptySprints })} />Show empty sprints</label>
					<div class="px-3 pt-2 text-xs font-semibold text-muted" id="density-h">Density</div>
					<div role="radiogroup" aria-labelledby="density-h">
						<label class="menu-item cursor-pointer"><input type="radio" name="backlog-density" checked={view.density === 'comfortable'} onchange={() => setView({ density: 'comfortable' })} />Comfortable</label>
						<label class="menu-item cursor-pointer"><input type="radio" name="backlog-density" checked={view.density === 'compact'} onchange={() => setView({ density: 'compact' })} />Compact</label>
					</div>
				{/snippet}
			</Menu>
			<Menu label="Backlog actions" align="right" triggerClass="icon-btn size-8" width="w-52">
				{#snippet trigger()}<Ellipsis size={16} />{/snippet}
				{#snippet children(close)}
					{#if ctx.canWrite}<button role="menuitem" class="menu-item w-full" onclick={() => { close(); createSprint(); }}>Create sprint</button>{/if}
					<a role="menuitem" class="menu-item" href={`/s/${ctx.key}/settings/board`}>Board settings</a>
					<button role="menuitem" class="menu-item w-full" onclick={() => { close(); for (const c of containers) collapsed.add(c.id); }}>Collapse all</button>
					<button role="menuitem" class="menu-item w-full" onclick={() => { close(); collapsed.clear(); }}>Expand all</button>
				{/snippet}
			</Menu>
		</div>
	</div>

	{#if view.insights}
		<section class="mb-3 grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2" aria-label="Insights" transition:fold>
			<div>
				<h2 class="mb-1 text-sm font-semibold">Sprint progress{focusSprint ? `: ${focusSprint.title}` : ''}</h2>
				{#if focusSprint}
					{@const t = totals(focusSprint.id)}
					{@const sum = t.byCat.todo + t.byCat.inprogress + t.byCat.done}
					<div class="flex h-2 overflow-hidden rounded-pill bg-btn-secondary" role="img" aria-label={`${t.byCat.done} of ${sum} ${byCount ? 'items' : 'points'} done`}>
						<span class="meter bg-success" style="width:{sum ? (t.byCat.done / sum) * 100 : 0}%"></span>
						<span class="meter bg-accent" style="width:{sum ? (t.byCat.inprogress / sum) * 100 : 0}%"></span>
					</div>
					<p class="mt-1 text-xs text-muted">{t.byCat.done} done, {t.byCat.inprogress} in progress, {t.byCat.todo} to do ({byCount ? 'items' : 'story points'})</p>
				{:else}<p class="text-sm text-muted">No open sprint.</p>{/if}
				{#if focusSprint}
					<h2 class="mt-3 mb-1 text-sm font-semibold">Sprint commitment</h2>
					{#if commit}
						<p class="text-sm" data-testid="commitment">
							Committed <strong class="tabular-nums">{commit.start}</strong> {byCount ? 'items' : 'points'} at the start, <strong class="tabular-nums">{commit.now}</strong> now
							<span class="{commit.delta > 0 ? 'text-warning-text' : commit.delta < 0 ? 'text-success-text' : 'text-muted'} tabular-nums">({commit.delta > 0 ? '+' : ''}{commit.delta})</span>
						</p>
					{:else}
						<p class="text-sm text-muted" data-testid="commitment">{focusSprint.state === 'active' ? 'This sprint started before commitments were recorded.' : 'The commitment is recorded when the sprint starts.'}</p>
					{/if}
					<h2 class="mt-3 mb-1 text-sm font-semibold">Work types</h2>
					<ul class="flex flex-wrap gap-x-3 gap-y-1" aria-label="Work types in the sprint">
						{#each types as t (t.type ?? '')}
							<li class="flex items-center gap-1 text-sm"><TypeIcon type={t.type} />{t.type ?? 'No type'} <span class="text-muted tabular-nums">{t.count}</span></li>
						{:else}<li class="text-sm text-muted">Nothing planned yet.</li>{/each}
					</ul>
				{/if}
			</div>
			<div>
				<h2 class="mb-1 text-sm font-semibold">Workload by assignee</h2>
				<ul class="flex flex-col gap-1" aria-label="Workload by assignee">
					{#each loads as l (l.user?.login ?? '')}
						<li class="flex items-center gap-2 text-sm">
							<Avatar user={l.user} size={20} /><span class="min-w-0 flex-1 truncate">{l.user ? (l.user.name ?? l.user.login) : 'Unassigned'}</span>
							<span class="tabular-nums text-muted">{l.value} {byCount ? (l.value === 1 ? 'item' : 'items') : 'pts'}</span>
						</li>
					{:else}<li class="text-sm text-muted">Nothing planned yet.</li>{/each}
				</ul>
			</div>
		</section>
	{/if}

	{#if kb.on && kb.backlog && kb.selected && ctx.sid && !ctx.itemsLoading}
		<KanbanBacklog sid={ctx.sid} {space} items={visible} backlog={kb.backlog} selected={kb.selected} canWrite={ctx.canWrite} spaceKey={ctx.key} />
	{:else if ctx.itemsLoading}
		<div class="flex flex-col gap-2" aria-busy="true">{#each [1, 2, 3, 4, 5] as i (i)}<div class="skeleton h-10"></div>{/each}</div>
	{:else if ctx.itemsError}
		<div class="rounded-md border border-line p-6">
			<p class="mb-3">We could not load the backlog. {(ctx.itemsError as Error).message}</p>
			<button class="btn btn-secondary" onclick={() => ctx.refetchItems()}>Try again</button>
		</div>
	{:else}
		<div class="flex gap-3 max-md:flex-col">
		{#if view.epicPanel || view.versionPanel}
			<!-- Sticky, so the epic panel stays in view (and a drop target) while rows further down are dragged. -->
			<aside class="flex w-56 shrink-0 flex-col gap-3 max-md:w-full md:sticky md:top-0 md:self-start" aria-label="Backlog panels" transition:fold={{ axis: 'auto', duration: MOTION_MS.slow }}>
				{#if view.epicPanel}
					<section class="rounded-md border border-line p-2" aria-label="Epics" transition:fold>
						<h2 class="px-1 pb-1 text-sm font-semibold">Epics</h2>
						<button class="menu-item w-full {!filter.parents?.length ? 'text-link' : ''}" onclick={() => setFilter({ parents: undefined })}>All work</button>
						{#each epicList as e (e.id)}
							{@const kids = scope.filter((i) => i.parentId === e.id)}
							{@const done = kids.filter((i) => i.state === 'CLOSED').length}
							<button
								data-drop-key={`epic:${e.id}`}
								data-epic={e.key}
								class="menu-item w-full flex-col items-start gap-0.5 {filter.parents?.includes(e.id) ? 'bg-selected text-link' : ''} {(dragging && hoverBox === `epic:${e.id}`) || (dragEpic && overEpic === e.id && dragEpic !== e.id) ? 'row-over' : ''}"
								aria-pressed={filter.parents?.includes(e.id) ?? false}
								aria-keyshortcuts={ctx.canWrite ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
								title={ctx.canWrite ? 'Drag, or press Alt+Up or Alt+Down, to reorder' : undefined}
								draggable={ctx.canWrite}
								ondragstart={(ev) => {
									dragEpic = e.id;
									ev.dataTransfer?.setData('text/plain', e.key);
								}}
								ondragover={(ev) => {
									if (!dragEpic) return;
									ev.preventDefault();
									overEpic = e.id;
								}}
								ondrop={(ev) => {
									if (!dragEpic) return;
									ev.preventDefault();
									const d = dragEpic;
									dragEpic = overEpic = null;
									void rankEpic(d, e.id);
								}}
								ondragend={() => (dragEpic = overEpic = null)}
								onkeydown={(ev) => epicKey(ev, e.id)}
								onclick={() => setFilter({ parents: filter.parents?.includes(e.id) ? undefined : [e.id] })}
							>
								<span class="w-full truncate text-left">{e.title}</span>
								<span class="h-1 w-full overflow-hidden rounded-pill bg-btn-secondary"><span class="meter block h-full bg-success" style="width:{kids.length ? (done / kids.length) * 100 : 0}%"></span></span>
								<span class="text-xs text-muted">{e.key} · {done} of {kids.length} done</span>
							</button>
						{/each}
						<button class="menu-item w-full {filter.parents?.includes('none') ? 'bg-selected text-link' : ''}" onclick={() => setFilter({ parents: filter.parents?.includes('none') ? undefined : ['none'] })}>Work without an epic</button>
						{#if ctx.canWrite}
							<form class="mt-1" onsubmit={(e) => { e.preventDefault(); createEpic(); }}>
								<input class="input h-7 text-sm" placeholder="+ New epic, press Enter" aria-label="New epic name" bind:value={newEpic} />
							</form>
						{/if}
					</section>
				{/if}
				{#if view.versionPanel}
					<section class="rounded-md border border-line p-2" aria-label="Versions" transition:fold>
						<h2 class="px-1 pb-1 text-sm font-semibold">Versions</h2>
						<button class="menu-item w-full {!filter.versions?.length ? 'text-link' : ''}" onclick={() => setFilter({ versions: undefined })}>All versions</button>
						{#each versions as v (v)}
							<button class="menu-item w-full {filter.versions?.includes(v) ? 'bg-selected text-link' : ''}" aria-pressed={filter.versions?.includes(v) ?? false} onclick={() => setFilter({ versions: filter.versions?.includes(v) ? undefined : [v] })}>{v}</button>
						{:else}<p class="px-2 text-xs text-muted">No versions yet. Add them on the Releases tab.</p>{/each}
					</section>
				{/if}
			</aside>
		{/if}
		<div class="flex min-w-0 flex-1 flex-col gap-4">
			{#each containers as c (c.id)}
				{@const t = totals(c.sprint ? c.id : null)}
				{@const open = !collapsed.has(c.id)}
				{@const ids = (lists[c.id] ?? []).filter((x) => !x.isDndShadowItem)}
				{@const allOn = ids.length > 0 && ids.every((x) => selected.has(x.id))}
				{#if c.id === 'backlog' && lastSprint && ctx.canWrite && (lists.backlog ?? []).length}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						class="group -my-1 flex cursor-row-resize touch-none items-center gap-2 py-1 text-xs text-muted select-none"
						role="separator"
						aria-orientation="horizontal"
						aria-label={`Divider: drag down or use the arrow keys to move backlog items into ${lastSprint.title}`}
						aria-valuenow={dividerN}
						tabindex="0"
						data-backlog-divider
						onpointerdown={dividerDown}
						onkeydown={dividerKey}
					>
						<span class="h-0.5 flex-1 rounded-pill {dividerDrag || dividerN ? 'bg-accent' : 'bg-line group-hover:bg-accent'}"></span>
						<span aria-live="polite">{dividerN ? `Move ${dividerN} ${dividerN === 1 ? 'item' : 'items'} into ${lastSprint.title}` : 'Drag to plan'}</span>
						<span class="h-0.5 flex-1 rounded-pill {dividerDrag || dividerN ? 'bg-accent' : 'bg-line group-hover:bg-accent'}"></span>
					</div>
				{/if}
				<section class="rounded-md bg-sunken p-2" aria-labelledby={`h-${c.id}`}>
					<header class="flex flex-wrap items-center gap-2 px-1 pb-2">
						<input type="checkbox" class="ml-1" aria-label={`Select all in ${c.sprint ? c.sprint.title : 'Backlog'}`} checked={allOn} indeterminate={!allOn && ids.some((x) => selected.has(x.id))} disabled={!ids.length} onchange={() => selectAll(c.id, !allOn)} />
						<button class="icon-btn size-6" aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'} onclick={() => (open ? collapsed.add(c.id) : collapsed.delete(c.id))}>
							<ChevronRight size={16} class="chev" />
						</button>
						<h2 id={`h-${c.id}`} class="font-semibold">{c.sprint ? c.sprint.title : 'Backlog'}</h2>
						{#if c.sprint}
							<span class="text-sm text-muted">{fmtDate(c.sprint.startDate)} to {fmtDate(sprintEnd(c.sprint))}</span>
							{#if c.sprint.state === 'active'}<span class="rounded-xs bg-success-subtle px-1.5 text-xs font-semibold text-success-text">Active</span>
								<span class="text-sm text-muted" data-testid="sprint-days-left">{sprintDaysLeft(c.sprint, space.config).text}</span>{/if}
							{#if c.sprint.auto && c.sprint.state !== 'closed'}
								{@const at = c.sprint.state === 'future' ? c.sprint.startAt : c.sprint.endAt}
								<span class="rounded-xs bg-accent-subtle px-1.5 text-xs text-link" data-testid="sprint-auto" title={at ? `${c.sprint.state === 'future' ? 'Starts' : 'Completes'} automatically on ${new Date(at).toLocaleString()}` : undefined}>{c.sprint.state === 'future' ? 'Starts automatically' : 'Completes automatically'}</span>
							{/if}
						{/if}
						<span class="text-sm text-muted">({t.count} work {t.count === 1 ? 'item' : 'items'})</span>
						<span class="ml-auto flex items-center gap-2">
							<span class="sr-only">{byCount ? `${t.count} items` : `${t.points} pts`}</span>
							<span class="flex gap-1" aria-label={`${byCount ? 'Work items' : 'Story points'}: ${t.byCat.todo} to do, ${t.byCat.inprogress} in progress, ${t.byCat.done} done`} role="img">
								<span class="min-w-6 rounded-pill bg-btn-secondary px-1.5 text-center text-xs tabular-nums" title={`To do (${byCount ? 'work items' : 'story points'})`}>{t.byCat.todo}</span>
								<span class="min-w-6 rounded-pill bg-accent-subtle px-1.5 text-center text-xs text-link tabular-nums" title={`In progress (${byCount ? 'work items' : 'story points'})`}>{t.byCat.inprogress}</span>
								<span class="min-w-6 rounded-pill bg-success-subtle px-1.5 text-center text-xs text-success-text tabular-nums" title={`Done (${byCount ? 'work items' : 'story points'})`}>{t.byCat.done}</span>
							</span>
							{#if ctx.canWrite}
								{#if c.sprint?.state === 'future'}
									<button
										class="btn btn-secondary btn-sm"
										disabled={hasActive || t.count === 0}
										title={hasActive ? 'Complete the active sprint first' : t.count === 0 ? 'Add work to the sprint first' : undefined}
										onclick={() => {
											dialog = { mode: 'start', sprint: c.sprint! };
											dialogOpen = true;
										}}>Start sprint</button
									>
								{:else if c.sprint?.state === 'active'}
									<button
										class="btn btn-secondary btn-sm"
										onclick={() => {
											completing = c.sprint!;
											completeOpen = true;
										}}>Complete sprint</button
									>
								{:else}
									<button class="btn btn-secondary btn-sm" onclick={createSprint}>Create sprint</button>
								{/if}
								{#if c.sprint}
									<Menu label={`${c.sprint.title} actions`} align="right" triggerClass="icon-btn size-7" width="w-40">
										{#snippet trigger()}<Ellipsis size={16} />{/snippet}
										{#snippet children(close)}
											<button role="menuitem" class="menu-item" onclick={() => { close(); dialog = { mode: 'edit', sprint: c.sprint! }; dialogOpen = true; }}>Edit sprint</button>
											{#if c.sprint?.state === 'future' && futureIds.indexOf(c.sprint?.id ?? '') > 0}<button role="menuitem" class="menu-item" onclick={() => { close(); moveSprint(c.sprint!, -1); }}>Move sprint up</button>{/if}
											{#if c.sprint?.state === 'future' && futureIds.indexOf(c.sprint?.id ?? '') < futureIds.length - 1}<button role="menuitem" class="menu-item" onclick={() => { close(); moveSprint(c.sprint!, 1); }}>Move sprint down</button>{/if}
											<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); deleteSprint(c.sprint!); }}>Delete sprint</button>
										{/snippet}
									</Menu>
								{/if}
							{/if}
						</span>
					</header>
					{#if open}
					<!-- The fold (motion.md row 4): the whole body folds as one block, so it reverses smoothly mid-way. -->
					<div data-section-body transition:fold>
					{#if c.sprint?.goal}<p class="px-2 pb-2 text-sm text-muted">Goal: {c.sprint.goal}</p>{/if}
						<div
							class="drop-box flex min-h-10 flex-col overflow-hidden rounded-sm border border-line {dragging && hoverBox === c.id ? 'row-over' : ''}"
							data-drop-key={c.id}
							use:dndzone={{
								items: lists[c.id] ?? [],
								type: 'row',
								flipDurationMs: rendered >= 0 ? flipMs : 0,
								dragDisabled: !ctx.canWrite,
								dropTargetClasses: [],
								dropTargetStyle: {},
								morphDisabled: true,
								dropAnimationDisabled: !motion,
								transformDraggedElement: lift
							}}
							onmousedowncapture={() => ctx.canWrite && beginHold()}
							ontouchstartcapture={() => ctx.canWrite && beginHold()}
							onconsider={(e) => consider(c.id, e)}
							onfinalize={(e) => finalize(c.id, e)}
						>
							{#each lists[c.id] ?? [] as it (it.id)}
								<div data-row-id={it.id} animate:flip={{ duration: flipMs, easing: cubicOut }}>
									{#if it.isDndShadowItem}
										<div class="h-row rounded-xs border border-dashed border-[var(--ba-drop-border)] bg-[var(--ba-drop-bg)]"></div>
									{:else}
										<Row
											item={it}
											{space}
											href={`/s/${ctx.key}/item/${it.number}`}
											selected={selected.has(it.id)}
											active={panelItem?.id === it.id}
											flashBy={ctx.flashes.get(it.id)}
												epic={it.parentId ? epics.get(it.parentId) : undefined}
												onclick={(e) => onRow(it, e)}
												hidden={view.hidden}
												oncontextmenu={(e) => { e.preventDefault(); menu = { x: e.clientX, y: e.clientY, item: it }; }}
												editing={editing?.id === it.id ? editing.field : null}
												epics={epicList}
												{people}
												onedit={(field) => ctx.canWrite && (editing = { id: it.id, field })}
												onsave={(field, v) => saveEdit(it, field, v)}
												oncancel={() => (editing = null)}
												compact={view.density === 'compact'}
											/>
									{/if}
								</div>
							{/each}
						</div>
							{#if (lists[c.id] ?? []).length === 0}
								<div class="mt-1 rounded-sm border-2 border-dashed border-line px-3 py-4 text-center text-sm text-muted" data-testid={`empty-${c.sprint ? 'sprint' : 'backlog'}`}>
									{c.sprint ? 'Nothing planned yet. Drag work here from the backlog, or create it below.' : 'The backlog is empty. Work you create shows up here, ready to plan into a sprint.'}
								</div>
							{/if}
						{#if ctx.canWrite}
							{#if creatingIn === c.id}
								<form class="mt-1" in:fadeQuick onsubmit={(e) => { e.preventDefault(); inlineCreate(c.id); }}>
									<!-- svelte-ignore a11y_autofocus -->
									<input class="input" placeholder="What needs doing? Press Enter to add" aria-label="New item title" bind:value={newTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (creatingIn = null)} onblur={() => !newTitle && (creatingIn = null)} />
								</form>
							{:else}
								<button class="btn btn-subtle btn-sm mt-1 text-muted" onclick={() => { creatingIn = c.id; newTitle = ''; }}><Plus size={14} /> Create</button>
							{/if}
						{/if}
					</div>
					{/if}
				</section>
			{/each}
			{#if completed.length}
				<section class="rounded-md border border-line p-2" aria-labelledby="h-completed">
					<h2 id="h-completed" class="px-1">
						<button class="flex items-center gap-1 font-semibold" aria-expanded={showCompleted} onclick={() => (showCompleted = !showCompleted)}>
							<ChevronRight size={16} class="chev" />Completed sprints <span class="text-sm font-normal text-muted">({completed.length})</span>
						</button>
					</h2>
					{#if showCompleted}
						<ul class="mt-2 flex flex-col gap-1" transition:fold>

							{#each completed as cs (cs.id)}
								<li class="flex items-center gap-2 rounded-sm bg-surface px-2 py-1 text-sm">
									<span class="font-semibold">{cs.title}</span>
									<span class="text-muted">{fmtDate(cs.startDate)} to {fmtDate(sprintEnd(cs))}</span>
									{#if ctx.canWrite}
										<span class="ml-auto"><Menu label={`${cs.title} actions`} align="right" triggerClass="icon-btn size-7" width="w-44">
											{#snippet trigger()}<Ellipsis size={16} />{/snippet}
											{#snippet children(close)}
												<button role="menuitem" class="menu-item" disabled={hasActive} title={hasActive ? 'Complete the active sprint first' : undefined} onclick={() => { close(); reopenSprint(cs); }}>Reopen sprint</button>
												<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); hideSprint(cs); }}>Delete sprint</button>
											{/snippet}
										</Menu></span>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			{/if}
		</div>
		</div>
	{/if}
</div>

{#if ctx.sid}
	<BulkBar sid={ctx.sid} {space} {selected} {people} items={scope} canDelete={ctx.isAdmin} canMerge={ctx.canWrite} />
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} label={`${menu.item.key} actions`} items={menuItems(menu.item)} onclose={() => (menu = null)} />
{/if}

{#if panelItem && ctx.sid}
	<ItemPanel sid={ctx.sid} item={panelItem} onclose={closePanel} />
{/if}

{#if dialog && ctx.sid}
	<SprintDialog bind:open={dialogOpen} sid={ctx.sid} sprint={dialog.sprint} mode={dialog.mode} itemCount={totals(dialog.sprint.id).count} actor={space.config.automation.actor?.login ?? null} />
{/if}
{#if splitting && ctx.sid}
	<SplitDialog bind:open={splitOpen} sid={ctx.sid} {space} item={splitting} ondone={() => ctx.sid && qc.invalidateQueries({ queryKey: qk.items(ctx.sid) })} />
{/if}
{#if completing && ctx.sid}
	<CompleteSprintDialog bind:open={completeOpen} sid={ctx.sid} {space} sprint={completing} items={ctx.items ?? []} />
{/if}

<style>
	/* Only the hovered sprint or backlog lights up, with a colour change (no outline on every list, no size change). */
	.drop-box {
		transition: background-color 150ms ease-out;
	}
	:global(.row-over) {
		background: var(--ba-drop-bg);
		box-shadow: inset 0 0 0 1px var(--ba-drop-border);
	}
	:global(.drag-lift) {
		box-shadow: var(--ba-shadow-drag);
		cursor: grabbing;
	}
	@media (prefers-reduced-motion: reduce) {
		.drop-box {
			transition: none;
		}
	}
</style>
