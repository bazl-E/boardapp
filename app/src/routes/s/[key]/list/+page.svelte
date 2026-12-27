<!--
	S16: list view. A table of the space's items with a column chooser, sorting, inline edits and bulk actions.
	Wave 5: header menus and column widths, a row menu, more inline editors, a saved view (own or for everyone)
	with Save and Reset, format rules, a chart of the list, CSV export and rows in pages of 50.
-->
<script lang="ts">
	import { featureOn } from '#lib/settings/tabs.js';
	import type { FormatRule, Item, ItemDetail, ListView } from '@boardapp/shared';
	import { displayLabels, isFieldLabel, isFlagged } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { fadeQuick, flipMs } from '#lib/ui/motion.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { liveSearch } from '#lib/liveUrl.js';
	import { api } from '#lib/api.js';
	import { fmtDate, timeAgo } from '#lib/board.js';
	import { decodeFilter } from '#lib/filterUrl.js';
	import { applyFilter } from '#lib/filters/apply.js';
	import FilterBar from '#lib/filters/FilterBar.svelte';
	import BulkBar from '#lib/backlog/BulkBar.svelte';
	import { sendToOps, toCsv } from '#lib/backlog/bulk.js';
	import { runBatch } from '#lib/batch.js';
	import ContextMenu, { type CtxItem } from '#lib/board/ContextMenu.svelte';
	import ItemPanel from '#lib/item/ItemPanel.svelte';
	import { moveItem, patchItem, setField, usersFor } from '#lib/item/actions.js';
	import { ALL_PARTS, copyItem } from '#lib/item/itemOps.js';
	import { setRel } from '#lib/item/itemRels.js';
	import { allColumns, clampWidth, customText, encodeSort, makeComparator, nextSort, parseSort, rangeIds, resolutionOf, shiftColumn, startField, toggleColumn, componentsOf, affectsOf, type ColumnId, type Sort } from '#lib/list/columns.js';
	import { CREATE_IN_GROUP, GROUP_BYS, PAGE_SIZE, canRank, cellText, groupCreateValues, groupRows, isDone, moveColumn, nestChildren, pageInfo, rankMove, rowsAsCsvRows, rowsAsText, type GroupBy } from '#lib/list/view.js';
	import { applyViewParams, baseView, compactView, loadPersonal, normalizeView, sameView, savePersonal, urlHasView } from '#lib/list/listView.js';
	import { colorClass, formatFor } from '#lib/list/formatRules.js';
	import ListChart from '#lib/list/ListChart.svelte';
	import { groupFoldsKey, loadGroupFolds, saveGroupFolds } from '#lib/list/groupFolds.js';
	import FormatRulesDialog from '#lib/list/FormatRulesDialog.svelte';
	import { newRequestId, qk, replaceItem } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { getSpaceCtx, openCreate, ui } from '#lib/ui.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import Menu from '#lib/ui/Menu.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { ArrowDown, ArrowUp, ChartColumn, ChevronRight, Columns3, Copy, Download, Ellipsis, Flag, Paintbrush, Pencil, Plus } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const me = $derived(ui.me?.user.login);
	const filter = $derived(decodeFilter(page.url.searchParams));
	const sort = $derived(parseSort(page.url.searchParams.get('sort')));
	const all = $derived(ctx.items ?? []);
	const titles = $derived(new Map(all.map((i) => [i.id, i.title])));
	// View options in the URL (inventory 34, 79): done=hide, group=<field>, nest=1 (children under parents).
	const hideDone = $derived(page.url.searchParams.get('done') === 'hide');
	const groupBy = $derived((GROUP_BYS.find((g) => g.id === page.url.searchParams.get('group'))?.id ?? 'none') as GroupBy);
	const nest = $derived(page.url.searchParams.get('nest') === '1');
	function setParam(k: string, v: string | null) {
		const sp = new URLSearchParams(liveSearch(page.url));
		if (v) sp.set(k, v);
		else sp.delete(k);
		goto(`?${sp}`, { replace: true, reset: false });
	}

	/* Project custom fields (custom field columns, the Start date column) */
	const customFieldsQ = createQuery(() => ({
		queryKey: ['custom-fields', ctx.sid ?? ''],
		queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid: ctx.sid! } }),
		enabled: !!ctx.sid,
		staleTime: 300_000
	}));
	const fields = $derived(customFieldsQ.data?.fields ?? []);
	const startF = $derived(startField(fields));
	const versionsQ = createQuery(() => ({ queryKey: qk.versions(ctx.sid ?? ''), queryFn: () => api('GET /spaces/:sid/versions', { params: { sid: ctx.sid! } }), enabled: !!ctx.sid && ctx.canWrite, staleTime: 300_000 }));

	// Sort a copy: with no filter applyFilter can hand back the cached items array itself. Sorting that in
	// place mutated the query cache and kept the same reference, so changing the sort never re-rendered.
	const rows = $derived([...applyFilter(all, filter, space, me)].filter((i) => !hideDone || !isDone(i, space)).sort(makeComparator(sort, space, titles, fields)));

	/* rows in pages of 50 (gap row 118) */
	let limit = $state(PAGE_SIZE);
	const paging = $derived(pageInfo(rows.length, limit));
	/*
	 * Folded groups: the group header stays, its rows fade out (motion.md row 10). Remembered per person, per
	 * space and per grouping in this browser (list/groupFolds.ts); restored folds apply without motion.
	 */
	const foldedGroups = new SvelteSet<string>();
	const foldsKey = $derived(groupFoldsKey(me ?? '', ctx.key, groupBy));
	$effect(() => {
		const k = foldsKey;
		untrack(() => {
			foldedGroups.clear();
			for (const g of loadGroupFolds(k)) foldedGroups.add(g);
		});
	});
	function toggleGroup(key: string) {
		if (foldedGroups.has(key)) foldedGroups.delete(key);
		else foldedGroups.add(key);
		saveGroupFolds(foldsKey, foldedGroups);
	}
	const display = $derived.by(() => {
		let offset = 0;
		const out = [];
		for (const g of groupRows(rows, groupBy, space)) {
			const full = nest ? nestChildren(g.items) : g.items.map((item) => ({ item, depth: 0 }));
			const list = groupBy !== 'none' && foldedGroups.has(g.key) ? [] : full.slice(0, Math.max(0, limit - offset));
			out.push({ ...g, list, offset });
			offset += list.length;
			if (offset >= limit) break;
		}
		return out;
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
			await navigator.clipboard.writeText(rowsAsText(picked, shown, space, titles, fields));
			toast(`Copied ${picked.length} ${picked.length === 1 ? 'row' : 'rows'}`, 'success');
		} catch {
			toast('Could not copy to the clipboard', 'error');
		}
	}

	/* CSV export of the shown columns and every matching row (gap row 119) */
	function exportCsv() {
		const csv = toCsv(rowsAsCsvRows(rows, shown, space, titles, fields));
		const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = `${space.key}-list.csv`;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		toast(`Exported ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`, 'success');
	}

	/* inline create at the bottom of the table, or in a group (the "+" on a group header) */
	let creating = $state(false);
	let creatingIn = $state<string | null>(null);
	let newTitle = $state('');
	async function inlineCreate(groupKey?: string) {
		const title = newTitle.trim();
		if (!title || !ctx.sid) return;
		newTitle = '';
		const g = groupKey !== undefined ? groupCreateValues(groupBy, groupKey) : null;
		try {
			const item = await api('POST /spaces/:sid/items', {
				params: { sid: ctx.sid },
				body: {
					repo: space.config.defaultRepo || space.repos[0]!.id,
					type: g?.type ?? 'Task',
					title,
					fields: g?.fields ?? [],
					...(g?.assignees ? { assignees: g.assignees } : {}),
					...(g?.labels ? { labels: g.labels } : {}),
					clientRequestId: newRequestId()
				}
			});
			qc.setQueryData<Item[]>(qk.items(ctx.sid), (old) => replaceItem(old, item));
			toast(`${item.key} created`, 'success');
		} catch (e) {
			toastError(e, 'Could not create the item');
			newTitle = title;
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

	/* the list view: columns, widths and format rules here; sort, grouping, hide done and nesting in the URL (gap row 112) */
	let personal = $state<ListView | null>(null);
	const base = $derived(baseView(personal, space.config));
	let cols = $state<ColumnId[]>(normalizeView(null).columns as ColumnId[]);
	let widths = $state<Record<string, number>>({});
	let rules = $state<FormatRule[]>([]);
	function applyView(v: ListView, params: boolean) {
		const n = normalizeView(v);
		cols = n.columns as ColumnId[];
		widths = { ...n.widths };
		rules = [...(n.rules ?? [])];
		if (params) {
			const sp = applyViewParams(new URLSearchParams(liveSearch(page.url)), n);
			if (sp.toString() !== new URLSearchParams(liveSearch(page.url)).toString()) goto(`?${sp}`, { replace: true, reset: false });
		}
	}
	// Open on the saved view (own, else the space's). Its sort and grouping apply unless the link names its own.
	let loadedFor = '';
	$effect(() => {
		const key = ctx.key;
		if (key === loadedFor) return;
		loadedFor = key;
		untrack(() => {
			personal = loadPersonal(key);
			applyView(baseView(personal, space.config).view, !urlHasView(page.url.searchParams));
		});
	});
	const current = $derived<ListView>({ columns: cols, widths, rules, sort: encodeSort(sort), group: groupBy === 'none' ? null : groupBy, hideDone, nest });
	const dirty = $derived(!sameView(current, base.view));
	function saveMine() {
		if (!savePersonal(ctx.key, current)) return toast('Could not save in this browser', 'error');
		personal = normalizeView(current);
		toast('List view saved for you', 'success');
	}
	function resetView() {
		applyView(base.view, true);
	}
	function useSpaceView() {
		savePersonal(ctx.key, null);
		personal = null;
		applyView(baseView(null, space.config).view, true);
		toast("Showing the space's list view");
	}
	let savingShared = $state(false);
	async function saveForEveryone() {
		if (!ctx.sid || !ctx.isAdmin) return;
		savingShared = true;
		try {
			const r = await api('PATCH /spaces/:sid/config', { params: { sid: ctx.sid }, body: { rev: space.config.rev, patch: { listView: compactView(current) } } });
			qc.setQueryData(qk.space(ctx.sid), (old: typeof space | undefined) => (old ? { ...old, config: r.config } : old));
			savePersonal(ctx.key, null);
			personal = null;
			toast('List view saved for everyone', 'success');
		} catch (e) {
			toastError(e, 'Could not save the list view');
		} finally {
			savingShared = false;
		}
	}
	function setCols(next: ColumnId[]) {
		cols = next;
	}
	function toggleCol(id: ColumnId) {
		setCols(toggleColumn(cols, id));
	}
	const colDefs = $derived(allColumns(fields).filter((c) => c.id !== 'points' || featureOn(space.config, 'estimation')));
	const shown = $derived(cols.map((id) => colDefs.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c));
	let pickQuery = $state('');

	/* drag a column header to reorder the columns */
	let dragCol = $state<number | null>(null);
	function dropCol(to: number) {
		if (dragCol == null) return;
		const ids = shown.map((c) => c.id);
		const next = moveColumn(ids, dragCol, to);
		dragCol = null;
		if (next !== ids) setCols(next);
	}
	/* resize a column: drag its edge, or arrow keys on the edge (gap row 104) */
	let resizing = $state<ColumnId | null>(null);
	function resizeDown(e: PointerEvent, id: ColumnId) {
		e.preventDefault();
		e.stopPropagation();
		const th = (e.currentTarget as HTMLElement).closest('th')!;
		const startX = e.clientX;
		const startW = th.getBoundingClientRect().width;
		resizing = id;
		const move = (ev: PointerEvent) => (widths = { ...widths, [id]: clampWidth(startW + ev.clientX - startX) });
		const up = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			resizing = null;
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
	}
	function resizeKey(e: KeyboardEvent, id: ColumnId) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		e.preventDefault();
		const th = (e.currentTarget as HTMLElement).closest('th')!;
		const w = widths[id] ?? th.getBoundingClientRect().width;
		widths = { ...widths, [id]: clampWidth(w + (e.key === 'ArrowRight' ? 16 : -16)) };
	}

	function setSort(col: ColumnId) {
		writeSort(nextSort(sort, col));
	}
	function writeSort(next: Sort | null) {
		const sp = new URLSearchParams(liveSearch(page.url));
		const v = encodeSort(next);
		if (v) sp.set('sort', v);
		else sp.delete('sort');
		goto(`?${sp}`, { replace: true, reset: false });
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
	function openPanel(it: Item) {
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
	function openItem(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		openPanel(it);
	}
	function closePanel() {
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.delete('item');
		const qs = sp.toString();
		goto(`${page.url.pathname}${qs ? '?' + qs : ''}`, { reset: false });
	}

	/* inline edit (gap row 106: summary, dates, labels, sprint, parent and fix version join status, priority, assignee, points) */
	const EDITABLE = new Set<ColumnId>(['title', 'status', 'priority', 'assignee', 'points', 'due', 'startDate', 'labels', 'sprint', 'parent', 'fixVersion']);
	const editable = (col: ColumnId) => ctx.canWrite && EDITABLE.has(col);
	let editing = $state<{ id: string; col: ColumnId } | null>(null);
	let draft = $state('');
	function startEdit(it: Item, col: ColumnId) {
		if (!editable(col)) return;
		editing = { id: it.id, col };
		if (col === 'points') draft = it.points == null ? '' : String(it.points);
		else if (col === 'title') draft = it.title;
		else if (col === 'labels') draft = displayLabels(it.labels).map((l) => l.name).join(', ');
		tick().then(() => {
			const el = document.querySelector('[data-editor]') as HTMLElement | null;
			el?.focus();
			if (el instanceof HTMLInputElement && el.type === 'text') el.select();
		});
	}
	function stopEdit(refocus = true) {
		const e = editing;
		editing = null;
		if (refocus && e) tick().then(() => (document.querySelector(`[data-cell="${e.id}:${e.col}"]`) as HTMLElement | null)?.focus());
	}
	const versionTitles = $derived([...new Set([...(versionsQ.data?.versions ?? []).filter((v) => v.state === 'open').map((v) => v.title), ...all.map((i) => i.milestone).filter((m): m is string => !!m)])].sort());
	/** Parents an item can get: epics for work items, any other non-sub-task item for sub-tasks. */
	const parentChoices = (it: Item) => all.filter((x) => x.id !== it.id && x.parentId !== it.id && (it.type === 'Subtask' ? x.type !== 'Subtask' : x.type === 'Epic'));
	async function save(it: Item, col: ColumnId, value: string) {
		if (!ctx.sid) return;
		const sid = ctx.sid;
		stopEdit();
		if (col === 'status' && value && value !== it.statusId) setField(qc, sid, it, { field: 'status', value });
		else if (col === 'priority' && (value || null) !== it.priorityId) setField(qc, sid, it, { field: 'priority', value: value || null });
		else if (col === 'sprint' && (value || null) !== it.sprintId) setField(qc, sid, it, { field: 'sprint', value: value || null });
		else if (col === 'due' && (value || null) !== it.dueDate) setField(qc, sid, it, { field: 'due', value: value || null });
		else if (col === 'assignee') {
			const logins = value ? [value] : [];
			if ((it.assignees[0]?.login ?? '') !== value || it.assignees.length > 1) patchItem(qc, sid, it, { assignees: logins }, { assignees: usersFor(logins, [...members, ...people]) });
		} else if (col === 'points') {
			const t = value.trim();
			const n = t === '' ? null : Number(t);
			if (n !== null && (!Number.isFinite(n) || n < 0)) return;
			if (n !== it.points) setField(qc, sid, it, { field: 'points', value: n });
		} else if (col === 'title') {
			const t = value.trim();
			if (t && t !== it.title) patchItem(qc, sid, it, { title: t }, { title: t });
		} else if (col === 'labels') {
			const want = [...new Set(value.split(',').map((v) => v.trim()).filter((v) => v && !isFieldLabel(v)))];
			const keep = it.labels.filter((l) => isFieldLabel(l.name));
			const now = displayLabels(it.labels).map((l) => l.name);
			if (want.join('\n') === now.join('\n')) return;
			const known = new Map(all.flatMap((x) => x.labels).map((l) => [l.name, l]));
			patchItem(qc, sid, it, { labels: [...keep.map((l) => l.name), ...want] }, { labels: [...keep, ...want.map((n) => known.get(n) ?? { name: n, color: 'ededed' })] });
		} else if (col === 'fixVersion' && (value || null) !== it.milestone) patchItem(qc, sid, it, { milestone: value || null }, { milestone: value || null });
		else if (col === 'startDate') {
			const cur = customText(it, startF);
			if (value === cur) return;
			try {
				const out = await api('PUT /items/:iid/start-date', { params: { iid: it.id }, body: { sid, date: value || null } });
				qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, { ...out, position: it.position }));
				if (!startF) qc.invalidateQueries({ queryKey: ['custom-fields', sid] });
			} catch (e) {
				toastError(e, `Could not save the start date of ${it.key}`);
			}
		} else if (col === 'parent' && (value || null) !== it.parentId) {
			try {
				if (it.parentId) await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: it.id }, query: { sid } });
				if (value) await api('POST /items/:iid/children', { params: { iid: value }, body: { sid, childId: it.id } });
				qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === it.id ? { ...x, parentId: value || null } : x)));
			} catch (e) {
				toastError(e, `Could not change the parent of ${it.key}`);
				qc.invalidateQueries({ queryKey: qk.items(sid) });
			}
		}
	}
	const editorKeys = (e: KeyboardEvent, it: Item, col: ColumnId) => {
		if (e.key === 'Enter') {
			// Stop here: the cell treats Enter on the summary as "open the item", so saving an edit also opened the panel.
			e.preventDefault();
			e.stopPropagation();
			save(it, col, (e.currentTarget as HTMLInputElement).value);
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			stopEdit();
		}
	};

	/**
	 * Date cells save on Enter or when focus leaves, never on each change: typing a date fires change for every
	 * complete intermediate value (year 0002, 0020...), which saved wrong dates.
	 */
	function dateBlur(e: FocusEvent, it: Item, col: ColumnId, before: string) {
		const v = (e.currentTarget as HTMLInputElement).value;
		if (editing && v !== before) save(it, col, v);
		else stopEdit(false);
	}

	/* keyboard: arrows move between cells, Enter edits (summary: F2 edits, Enter opens) */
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
		else if (e.key === 'F2' && editable(col)) {
			e.preventDefault();
			startEdit(it, col);
		} else if (e.key === 'Enter') {
			if (col !== 'title' && editable(col)) {
				e.preventDefault();
				startEdit(it, col);
			} else if (col === 'key' || col === 'title') {
				e.preventDefault();
				openPanel(it);
			}
		} else if (e.key === ' ' && e.target === e.currentTarget) {
			e.preventDefault();
			selected.has(it.id) ? selected.delete(it.id) : selected.add(it.id);
			anchor = it.id;
		} else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
			e.preventDefault();
			const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
			rowMenu = { x: b.left, y: b.bottom, item: it };
		}
	}

	/* row menu: the "..." at the end of a row, right-click, or Shift+F10 on a cell (gap row 107) */
	let rowMenu = $state<{ x: number; y: number; item: Item } | null>(null);
	async function rowAction<T>(run: (sid: string) => Promise<T>, fail: string): Promise<T | undefined> {
		if (!ctx.sid) return;
		try {
			return await run(ctx.sid);
		} catch (e) {
			toastError(e, fail);
		}
	}
	const copyText = (text: string, done: string) =>
		navigator.clipboard
			?.writeText(text)
			.then(() => toast(done))
			.catch(() => toast('Could not copy to the clipboard', 'error'));
	async function addComment(it: Item) {
		openPanel(it);
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => setTimeout(r, 100));
			const box = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="New comment"]');
			if (box) return box.focus();
		}
	}
	async function toggleFlagOf(it: Item) {
		const names = it.labels.map((l) => l.name);
		const on = isFlagged(it);
		const next = on ? names.filter((n) => n !== 'flagged') : [...names, 'flagged'];
		await rowAction((sid) => patchItem(qc, sid, it, { labels: next }, { labels: on ? it.labels.filter((l) => l.name !== 'flagged') : [...it.labels, { name: 'flagged', color: 'd73a4a' }], flagged: !on }), `Could not flag ${it.key}`);
	}
	async function sendRow(it: Item, where: 'top' | 'bottom') {
		const done = await rowAction(async (sid) => {
			await runBatch(sid, sendToOps(all, new Set([it.id]), where), () => {});
			await qc.invalidateQueries({ queryKey: qk.items(sid) });
			return true;
		}, `Could not move ${it.key}`);
		if (done) toast(`${it.key} sent to the ${where}`, 'success');
	}
	async function cloneRow(it: Item) {
		const created = await rowAction(async (sid) => {
			const d = await qc.fetchQuery({ queryKey: qk.item(it.id), queryFn: () => api('GET /items/:iid', { params: { iid: it.id }, query: { sid } }) });
			const made = await copyItem(sid, d as ItemDetail, `${it.title} (copy)`, ALL_PARTS);
			await setRel(qc, sid, made, 'clones', it, 'add').catch(() => undefined);
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, made));
			return made;
		}, `Could not clone ${it.key}`);
		if (created) toast(`Cloned as ${created.key}`, 'success', { label: 'Open', run: () => goto(`/s/${ctx.key}/item/${created.number}`) });
	}
	async function archiveRow(it: Item) {
		const ok = await confirmDialog({ title: `Archive ${it.key}?`, message: 'It leaves the board, backlog and list. You can restore it from the archived items.', confirmLabel: 'Archive' });
		if (!ok) return;
		const done = await rowAction(async (sid) => {
			await api('POST /items/:iid/archive', { params: { iid: it.id }, body: { sid } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it.id));
			return true;
		}, `Could not archive ${it.key}`);
		if (done) toast(`${it.key} archived`, 'success');
	}
	async function deleteRow(it: Item) {
		const ok = await confirmDialog({ title: `Delete ${it.key}?`, message: 'The issue is deleted on GitHub for good. This cannot be undone.', confirmLabel: 'Delete', tone: 'danger' });
		if (!ok) return;
		const done = await rowAction(async (sid) => {
			await api('DELETE /items/:iid', { params: { iid: it.id }, query: { sid } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it.id));
			return true;
		}, `Could not delete ${it.key}`);
		if (done) toast(`${it.key} deleted`, 'success');
	}
	function rowItems(it: Item): CtxItem[] {
		const w = ctx.canWrite;
		return [
			{ label: 'Open', onclick: () => openPanel(it) },
			{ label: 'Open in full page', onclick: () => goto(`/s/${ctx.key}/item/${it.number}`) },
			{ label: 'Copy link', onclick: () => copyText(`${location.origin}/browse/${it.key}`, 'Link copied') },
			{ label: 'Copy key', onclick: () => copyText(it.key, `${it.key} copied`) },
			{ label: 'Add comment', onclick: () => addComment(it), disabled: !w, separator: true },
			{ label: isFlagged(it) ? 'Remove flag' : 'Add flag', onclick: () => toggleFlagOf(it), disabled: !w },
			...(it.type !== 'Subtask' ? [{ label: 'Add sub-task', onclick: () => openCreate({ parentId: it.id, type: 'Subtask' }), disabled: !w }] : []),
			{ label: 'Link work item…', onclick: () => openPanel(it), disabled: !w },
			{ label: 'Send to top', onclick: () => sendRow(it, 'top'), disabled: !w, separator: true },
			{ label: 'Send to bottom', onclick: () => sendRow(it, 'bottom'), disabled: !w },
			{ label: 'Clone', onclick: () => cloneRow(it), disabled: !w, separator: true },
			{ label: 'Convert or move…', onclick: () => goto(`/s/${ctx.key}/item/${it.number}`), disabled: !w },
			{ label: 'Archive', onclick: () => archiveRow(it), disabled: !w },
			...(ctx.isAdmin ? [{ label: 'Delete', onclick: () => deleteRow(it), danger: true }] : [])
		];
	}

	/* format rules and chart */
	let rulesOpen = $state(false);
	let chartOpen = $state(false);
	const today = new Date().toISOString().slice(0, 10);
	const formats = $derived(new Map(rules.length ? rows.slice(0, limit).map((r) => [r.id, formatFor(rules, r, space, titles, fields, today)]) : []));

	const visibleLabels = (it: Item) => displayLabels(it.labels);
	const ariaSort = (col: ColumnId) => (sort?.col === col ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
	const widthStyle = (id: ColumnId) => (widths[id] ? `width:${widths[id]}px;min-width:${widths[id]}px;max-width:${widths[id]}px` : undefined);
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && selected.size && !panelItem && !editing && !rowMenu) selected.clear();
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
		{#if dirty}
			<span class="flex items-center gap-1" data-testid="view-changed">
				<span class="text-xs text-muted">View changed</span>
				<button class="btn btn-secondary btn-sm" onclick={saveMine}>Save</button>
				<button class="btn btn-subtle btn-sm" onclick={resetView}>Reset</button>
			</span>
		{/if}
		<label class="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={hideDone} onchange={(e) => setParam('done', e.currentTarget.checked ? 'hide' : null)} />Hide done</label>
		<label class="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={nest} onchange={(e) => setParam('nest', e.currentTarget.checked ? '1' : null)} />Children under parents</label>
		<select class="input h-8 w-auto" aria-label="Group rows by" value={groupBy} onchange={(e) => setParam('group', e.currentTarget.value === 'none' ? null : e.currentTarget.value)}>
			{#each GROUP_BYS as g (g.id)}<option value={g.id}>{g.id === 'none' ? g.label : `Group: ${g.label}`}</option>{/each}
		</select>
		<button class="btn btn-sm {rules.length ? 'bg-selected text-link' : 'btn-secondary'}" onclick={() => (rulesOpen = true)}><Paintbrush size={14} /> Format{rules.length ? ` (${rules.length})` : ''}</button>
		<button class="btn btn-sm {chartOpen ? 'bg-selected text-link' : 'btn-secondary'}" aria-pressed={chartOpen} onclick={() => (chartOpen = !chartOpen)}><ChartColumn size={14} /> Chart</button>
		<button class="btn btn-secondary btn-sm" onclick={exportCsv} disabled={!rows.length}><Download size={14} /> Export CSV</button>
		<Menu label="Choose columns" align="right" triggerClass="btn btn-secondary btn-sm" width="w-64">
			{#snippet trigger()}<Columns3 size={14} /> Columns{/snippet}
			{#snippet children()}
				<div class="px-2 pb-1"><input class="input h-7 text-sm" placeholder="Find a field" aria-label="Find a field" bind:value={pickQuery} /></div>
				<div class="max-h-80 overflow-auto">
					{#each colDefs.filter((c) => c.label.toLowerCase().includes(pickQuery.trim().toLowerCase())) as c (c.id)}
						<label class="menu-item flex items-center gap-2 {c.required ? 'opacity-60' : ''}">
							<input type="checkbox" checked={cols.includes(c.id)} disabled={c.required} onchange={() => toggleCol(c.id)} />
							{c.label}{#if c.id.startsWith('cf:')}<span class="ml-auto text-xs text-muted">Project field</span>{/if}
						</label>
					{/each}
				</div>
			{/snippet}
		</Menu>
		<Menu label="List view" align="right" triggerClass="icon-btn size-8" width="w-64">
			{#snippet trigger()}<Ellipsis size={16} />{/snippet}
			{#snippet children(close)}
				<p class="px-3 py-1 text-xs text-muted" data-testid="view-source">{base.source === 'personal' ? 'Showing your saved view' : base.source === 'shared' ? "Showing the space's view" : 'Showing the default view'}</p>
				<button role="menuitem" class="menu-item w-full" onclick={() => { close(); saveMine(); }}>Save view for me</button>
				{#if ctx.isAdmin}<button role="menuitem" class="menu-item w-full" disabled={savingShared} onclick={() => { close(); saveForEveryone(); }}>Save view for everyone</button>{/if}
				{#if personal}<button role="menuitem" class="menu-item w-full" onclick={() => { close(); useSpaceView(); }}>Use the space's view</button>{/if}
			{/snippet}
		</Menu>
	</div>
	<FilterBar {space} items={all} shown={rows.length} showSprints />

	{#if chartOpen && !ctx.itemsLoading}
		<ListChart {rows} {space} {titles} {fields} onclose={() => (chartOpen = false)} />
	{/if}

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
								class="group/th sticky top-0 z-[2] border-b border-line bg-surface px-2 text-left text-xs font-semibold whitespace-nowrap text-muted {c.id === 'key' ? 'left-9 z-[3]' : ''} {dragCol != null && dragCol !== hi ? 'outline-dashed outline-1 outline-line' : ''}"
								style={widthStyle(c.id)}
								aria-sort={ariaSort(c.id)}
								scope="col"
								draggable={resizing ? 'false' : 'true'}
								data-col={c.id}
								ondragstart={(e) => { dragCol = hi; e.dataTransfer?.setData('text/plain', c.id); }}
								ondragover={(e) => e.preventDefault()}
								ondrop={(e) => { e.preventDefault(); dropCol(hi); }}
								ondragend={() => (dragCol = null)}
							>
								<span class="flex items-center gap-0.5 pr-1">
									<button class="flex min-w-0 items-center gap-1 rounded-xs hover:text-fg" onclick={() => setSort(c.id)}>
										<span class="truncate">{c.label}</span>
										{#if sort?.col === c.id}{#if sort.dir === 'asc'}<ArrowUp size={12} />{:else}<ArrowDown size={12} />{/if}{/if}
									</button>
									<Menu label={`${c.label} column options`} triggerClass="icon-btn reveal size-6 opacity-0 group-hover/th:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 max-sm:opacity-100" width="w-48">
										{#snippet trigger()}<Ellipsis size={14} />{/snippet}
										{#snippet children(close)}
											<button role="menuitem" class="menu-item w-full" onclick={() => { close(); writeSort({ col: c.id, dir: 'asc' }); }}>Sort ascending</button>
											<button role="menuitem" class="menu-item w-full" onclick={() => { close(); writeSort({ col: c.id, dir: 'desc' }); }}>Sort descending</button>
											<button role="menuitem" class="menu-item w-full" disabled={hi === 0} onclick={() => { close(); setCols(shiftColumn(shown.map((x) => x.id), c.id, -1)); }}>Move left</button>
											<button role="menuitem" class="menu-item w-full" disabled={hi === shown.length - 1} onclick={() => { close(); setCols(shiftColumn(shown.map((x) => x.id), c.id, 1)); }}>Move right</button>
											{#if widths[c.id]}<button role="menuitem" class="menu-item w-full" onclick={() => { close(); const { [c.id]: _, ...rest } = widths; widths = rest; }}>Reset width</button>{/if}
											{#if !c.required}<button role="menuitem" class="menu-item w-full" onclick={() => { close(); toggleCol(c.id); }}>Remove column</button>{/if}
										{/snippet}
									</Menu>
								</span>
								<!-- A focusable separator is a window splitter (resizable with the arrow keys). -->
								<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
								<span
									class="absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none hover:bg-accent focus-visible:bg-accent {resizing === c.id ? 'bg-accent' : ''}"
									role="separator"
									aria-orientation="vertical"
									aria-label={`Resize ${c.label} column`}
									aria-valuenow={widths[c.id] ?? undefined}
									tabindex="0"
									data-resize={c.id}
									onpointerdown={(e) => resizeDown(e, c.id)}
									onkeydown={(e) => resizeKey(e, c.id)}
									ondragstart={(e) => e.preventDefault()}
								></span>
							</th>
						{/each}
						<th class="sticky top-0 z-[2] w-10 border-b border-line bg-surface"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each display as g (g.key)}
					{#if groupBy !== 'none'}
						<tr class="h-8 bg-sunken">
							<th colspan={shown.length + 2} scope="rowgroup" class="px-2 text-left text-xs font-semibold text-muted">
								<span class="flex items-center gap-2">
									<button
										class="-ml-1 flex items-center gap-1 rounded-xs px-1 hover:bg-hover"
										aria-expanded={!foldedGroups.has(g.key)}
										aria-label={`${foldedGroups.has(g.key) ? 'Expand' : 'Collapse'} ${g.name}`}
										onclick={() => toggleGroup(g.key)}
									><ChevronRight size={14} class="chev" /><span>{g.name} <span class="font-normal">({g.items.length})</span></span></button>
									{#if ctx.canWrite && CREATE_IN_GROUP.has(groupBy)}
										<button class="icon-btn size-6" aria-label={`Create in ${g.name}`} title={`Create in ${g.name}`} onclick={() => { creatingIn = g.key; newTitle = ''; }}><Plus size={14} /></button>
									{/if}
								</span>
							</th>
						</tr>
						{#if creatingIn === g.key}
							<tr>
								<td colspan={shown.length + 2} class="px-2 py-1">
									<form onsubmit={(e) => { e.preventDefault(); inlineCreate(g.key); }}>
										<!-- svelte-ignore a11y_autofocus -->
										<input in:fadeQuick class="input" placeholder={`New item in ${g.name}. Press Enter to add`} aria-label={`New item in ${g.name}`} bind:value={newTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (creatingIn = null)} onblur={() => !newTitle && (creatingIn = null)} />
									</form>
								</td>
							</tr>
						{/if}
					{/if}
					{#each g.list as row, gi (row.item.id)}
						{@const it = row.item}
						{@const r = g.offset + gi}
						{@const sel = selected.has(it.id)}
						{@const fmt = formats.get(it.id)}
						<tr
							transition:fadeQuick|global
							animate:flip={{ duration: flipMs(), easing: cubicOut }}
							class="h-10 border-b border-line last:border-b-0
 {rankable ? 'cursor-grab' : ''} {dropRow === r && dragRow !== r ? (dragRow != null && dragRow < r ? 'drop-below' : 'drop-above') : ''} {sel ? 'bg-selected' : panelItem?.id === it.id ? 'bg-hover' : fmt?.row ? colorClass(fmt.row) : isFlagged(it) ? 'bg-flagged-bg' : 'hover:bg-hover'} {ctx.flashes.get(it.id) ? 'live-flash' : ''}"
							aria-selected={sel}
							data-testid="list-row"
							data-key={it.key}
							data-format={fmt?.row ?? undefined}
							draggable={rankable}
							oncontextmenu={(e) => { e.preventDefault(); rowMenu = { x: e.clientX, y: e.clientY, item: it }; }}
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
								{@const cellFmt = fmt?.cells[c.id]}
								<td
									class="px-2 whitespace-nowrap outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-focus {widths[c.id] ? 'overflow-hidden text-ellipsis' : ''} {cellFmt ? colorClass(cellFmt) : ''} {c.id === 'key' ? 'sticky left-9 z-[1] ' + (cellFmt ? '' : sel ? 'bg-selected' : 'bg-raised') : ''} {c.id === 'title' && !widths[c.id] ? 'max-w-[28rem] min-w-48' : ''} {editable(c.id) ? 'cursor-pointer' : ''}"
									style={widthStyle(c.id)}
									tabindex={r === 0 && ci === 0 ? 0 : -1}
									data-pos={`${r}:${ci}`}
									data-cell={`${it.id}:${c.id}`}
									data-format={cellFmt ?? undefined}
									onkeydown={(e) => onCellKey(e, r, ci, it, c.id)}
									ondblclick={() => startEdit(it, c.id)}
								>
									{#if c.id === 'key'}
										<a href={`/s/${ctx.key}/item/${it.number}`} tabindex="-1" class="font-mono text-xs text-link hover:underline {it.state === 'CLOSED' ? 'line-through' : ''}" onclick={(e) => openItem(it, e)}>{it.key}</a>
									{:else if c.id === 'type'}
										<span class="flex items-center gap-1"><TypeIcon type={it.type} /><span class="max-md:hidden">{it.type ?? ''}</span></span>
									{:else if c.id === 'title'}
										{#if isEditing}
											<input data-editor class="input h-7 w-full py-0" type="text" aria-label={`Summary of ${it.key}`} bind:value={draft} maxlength="256" onkeydown={(e) => editorKeys(e, it, 'title')} onblur={() => stopEdit(false)} />
										{:else}
											<span class="group/title flex min-w-0 items-center gap-1" style:padding-left={row.depth ? `${row.depth * 20}px` : undefined} data-depth={row.depth}>
												{#if isFlagged(it)}<Flag size={12} class="shrink-0 fill-current text-flagged-icon" aria-label="Flagged" />{/if}
												<a href={`/s/${ctx.key}/item/${it.number}`} tabindex="-1" class="truncate hover:underline" onclick={(e) => openItem(it, e)}>{it.title}</a>
												{#if ctx.canWrite}<button class="icon-btn reveal size-6 shrink-0 opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100 max-sm:hidden" tabindex="-1" aria-label={`Edit summary of ${it.key}`} onclick={() => startEdit(it, 'title')}><Pencil size={12} /></button>{/if}
											</span>
										{/if}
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
									{:else if c.id === 'reporter'}
										{#if it.author}<span class="flex items-center gap-1.5"><Avatar user={it.author} size={20} /><span class="max-md:hidden">{it.author.name ?? it.author.login}</span></span>{/if}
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
												bind:value={draft}
												onkeydown={(e) => {
													if (e.key === 'Enter') (e.stopPropagation(), save(it, 'points', String(draft ?? '')));
													else if (e.key === 'Escape') (e.stopPropagation(), stopEdit());
												}}
												onblur={() => stopEdit(false)}
											/>
										{:else}
											<button class="min-w-8 rounded-xs text-left tabular-nums" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change points for ${it.key}`} onclick={() => startEdit(it, 'points')}>{it.points ?? ''}{#if it.points == null && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'sprint'}
										{#if isEditing}
											<select data-editor class="input h-7 py-0" aria-label={`Sprint of ${it.key}`} value={it.sprintId ?? ''} onchange={(e) => save(it, 'sprint', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												<option value="">Backlog</option>
												{#each space.sprints.filter((s) => s.state !== 'closed' || s.id === it.sprintId) as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
											</select>
										{:else}
											<button class="rounded-xs text-left" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change sprint of ${it.key}`} onclick={() => startEdit(it, 'sprint')}>{space.sprints.find((s) => s.id === it.sprintId)?.title ?? ''}{#if !it.sprintId && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'labels'}
										{#if isEditing}
											<input data-editor class="input h-7 w-56 py-0" type="text" list="list-labels" aria-label={`Labels of ${it.key}, separated by commas`} bind:value={draft} onkeydown={(e) => editorKeys(e, it, 'labels')} onblur={() => stopEdit(false)} />
										{:else}
											<button class="flex min-h-6 min-w-8 gap-1 rounded-xs" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change labels of ${it.key}`} onclick={() => startEdit(it, 'labels')}>
												{#each visibleLabels(it).slice(0, 3) as l (l.name)}<LabelChip label={l} />{/each}{#if visibleLabels(it).length > 3}<span class="text-xs text-muted">+{visibleLabels(it).length - 3}</span>{/if}
											</button>
										{/if}
									{:else if c.id === 'components'}
										{componentsOf(it).join(', ')}
									{:else if c.id === 'affects'}
										{affectsOf(it).join(', ')}
									{:else if c.id === 'due'}
										{#if isEditing}
											<input data-editor class="input h-7 py-0" type="date" aria-label={`Due date of ${it.key}`} value={it.dueDate ?? ''} onkeydown={(e) => editorKeys(e, it, 'due')} onblur={(e) => dateBlur(e, it, 'due', it.dueDate ?? '')} />
										{:else}
											<button class="min-w-8 rounded-xs text-left {it.dueDate && it.state === 'OPEN' && it.dueDate < today ? 'text-danger-text' : ''}" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change due date of ${it.key}`} onclick={() => startEdit(it, 'due')}>{fmtDate(it.dueDate)}{#if !it.dueDate && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'startDate'}
										{#if isEditing}
											<input data-editor class="input h-7 py-0" type="date" aria-label={`Start date of ${it.key}`} value={customText(it, startF)} onkeydown={(e) => editorKeys(e, it, 'startDate')} onblur={(e) => dateBlur(e, it, 'startDate', customText(it, startF))} />
										{:else}
											<button class="min-w-8 rounded-xs text-left" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change start date of ${it.key}`} onclick={() => startEdit(it, 'startDate')}>{fmtDate(customText(it, startF) || null)}{#if !customText(it, startF) && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'updated'}
										<span class="text-muted" title={new Date(it.updatedAt).toLocaleString()}>{timeAgo(it.updatedAt)}</span>
									{:else if c.id === 'created'}
										{#if it.createdAt}<span class="text-muted" title={new Date(it.createdAt).toLocaleString()}>{fmtDate(it.createdAt.slice(0, 10))}</span>{/if}
									{:else if c.id === 'resolved'}
										{#if it.closedAt}<span class="text-muted" title={new Date(it.closedAt).toLocaleString()}>{fmtDate(it.closedAt.slice(0, 10))}</span>{/if}
									{:else if c.id === 'resolution'}
										<span class={it.state === 'OPEN' ? 'text-muted' : ''}>{resolutionOf(it)}</span>
									{:else if c.id === 'subtasks'}
										{#if it.subIssues.total}
											<span class="flex items-center gap-1.5" title={`${it.subIssues.completed} of ${it.subIssues.total} done`}>
												<span class="h-1.5 w-12 overflow-hidden rounded-pill bg-btn-secondary"><span class="meter block h-full bg-success" style:width={`${(it.subIssues.completed / it.subIssues.total) * 100}%`}></span></span>
												<span class="text-xs text-muted tabular-nums">{it.subIssues.completed}/{it.subIssues.total}</span>
											</span>
										{/if}
									{:else if c.id === 'parent'}
										{#if isEditing}
											<select data-editor class="input h-7 max-w-56 py-0" aria-label={`Parent of ${it.key}`} value={it.parentId ?? ''} onchange={(e) => save(it, 'parent', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												<option value="">No parent</option>
												{#each parentChoices(it) as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
												{#if it.parentId && !parentChoices(it).some((p) => p.id === it.parentId)}<option value={it.parentId}>{titles.get(it.parentId) ?? 'Current parent'}</option>{/if}
											</select>
										{:else}
											<button class="block max-w-48 min-w-8 truncate rounded-xs text-left" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change parent of ${it.key}`} onclick={() => startEdit(it, 'parent')}>{it.parentId ? (titles.get(it.parentId) ?? '') : ''}{#if !it.parentId && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else if c.id === 'fixVersion'}
										{#if isEditing}
											<select data-editor class="input h-7 py-0" aria-label={`Fix version of ${it.key}`} value={it.milestone ?? ''} onchange={(e) => save(it, 'fixVersion', e.currentTarget.value)} onblur={() => stopEdit(false)} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), stopEdit())}>
												<option value="">No version</option>
												{#each versionTitles as v (v)}<option value={v}>{v}</option>{/each}
											</select>
										{:else}
											<button class="min-w-8 rounded-xs text-left" tabindex="-1" disabled={!ctx.canWrite} aria-label={`Change fix version of ${it.key}`} onclick={() => startEdit(it, 'fixVersion')}>{it.milestone ?? ''}{#if !it.milestone && ctx.canWrite}<span class="text-subtle">-</span>{/if}</button>
										{/if}
									{:else}
										{cellText(it, c.id, space, titles, fields)}
									{/if}
								</td>
							{/each}
							<td class="px-1">
								<button
									class="icon-btn size-7"
									aria-label={`Actions for ${it.key}`}
									aria-haspopup="menu"
									onclick={(e) => {
										const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
										rowMenu = { x: b.right - 224, y: b.bottom, item: it };
									}}><Ellipsis size={16} /></button
								>
							</td>
						</tr>
					{/each}
					{/each}
					{#if rows.length === 0}
						<tr><td colspan={shown.length + 2} class="p-8 text-center text-muted">No items match these filters.</td></tr>
					{/if}
				</tbody>
				{#if ctx.canWrite}
					<tfoot>
						<tr>
							<td colspan={shown.length + 2} class="px-2 py-1">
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
		<div class="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted">
			<span data-testid="list-count" aria-live="polite">{paging.shown} of {paging.total} work {paging.total === 1 ? 'item' : 'items'}</span>
			{#if paging.more > 0}<button class="btn btn-secondary btn-sm" onclick={() => (limit += PAGE_SIZE)}>Load {paging.more} more</button>{/if}
		</div>
	{/if}
</div>

<datalist id="list-labels">
	{#each [...new Set(all.flatMap((i) => displayLabels(i.labels).map((l) => l.name)))].sort() as l (l)}<option value={l}></option>{/each}
</datalist>

{#if ctx.sid}
	<BulkBar sid={ctx.sid} {space} {selected} {people} items={all} canDelete={ctx.isAdmin} canMerge={ctx.canWrite} />
{/if}

{#if rowMenu}
	<ContextMenu x={rowMenu.x} y={rowMenu.y} label={`${rowMenu.item.key} actions`} items={rowItems(rowMenu.item)} onclose={() => (rowMenu = null)} />
{/if}

<FormatRulesDialog bind:open={rulesOpen} {rules} {fields} onchange={(next) => (rules = next)} />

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
