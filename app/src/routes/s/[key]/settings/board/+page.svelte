<!-- S08: board settings. Columns (order, names, WIP), status mapping, statuses, custom filters. Admin only. -->
<script lang="ts">
	import type { Board, StatusCategory, StatusOption } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import QueryInput from '#lib/query/QueryInput.svelte';
	import { completionContext, queryProblem } from '#lib/query/context.js';
	import { tick, untrack } from 'svelte';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { api, ApiRequestError } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import { GripVertical, Lock, Plus, Trash2 } from '@lucide/svelte';
	import { CARD_FIELDS, COLOR_BY, customCardId } from '#lib/board/cards.js';
	import { copyBoardTo } from '#lib/board/copy.js';
	import { createQuery } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { isBoardFilter, savedFiltersKey } from '#lib/filters/saved.js';
	import { fetchSpace } from '#lib/queries.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { DEFAULT_WEEKDAYS, WEEKDAY_NAMES, parseDates } from '@boardapp/shared/reports/workdays';
	import { putStatuses as writeStatuses, type StatusInput } from '#lib/settings/statuses.js';
	import { statusTypesText } from '#lib/board/statusTypes.js';
	import { CARD_FIELD_LABELS, type CardField } from '#lib/board/view.js';
	import { CARD_DEFAULT_FIELDS } from '@boardapp/shared';

	const ctx = getSpaceCtx();
	const qctx = $derived(completionContext(ctx.space ? [ctx.space] : [], ctx.items ?? []));
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const customFieldsQ = createQuery(() => ({ queryKey: ['custom-fields', ctx.sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid: ctx.sid! } }), enabled: !!ctx.sid, staleTime: 300_000 }));
	/** Built-in card fields, then the space's custom fields (Start date is ours, shown in Details). */
	const cardFieldChoices = $derived([...CARD_FIELDS, ...(customFieldsQ.data?.fields ?? []).filter((f) => f.name !== 'Start date').map((f) => ({ id: customCardId(f.id), label: f.name }))]);

	type Chip = { id: string };
	type Col = { id: string; name: string; min: number | null; max: number | null; chips: Chip[] };
	let cols = $state.raw<Col[]>([]);
	let unmapped = $state.raw<Chip[]>([]);
	let filters = $state<Board['customFilters']>([]);
	let laneBy = $state<Board['swimlanes']['by']>('none');
	let laneQueries = $state<{ id: string; name: string; query: string }[]>([]);
	let kanbanBacklog = $state(false);
	let hideDays = $state<number>(14);
	let parallel = $state(false);
	let boardQuery = $state('');
	let cardFields = $state<string[]>([]);
	let colorBy = $state<Board['card']['colorBy']>('none');
	let colorQueries = $state<{ id: string; query: string; color: string }[]>([]);
	// Working days (space setting, edited here): weekdays that count and holidays.
	let wdOn = $state(false);
	let wdDays = $state<number[]>([...DEFAULT_WEEKDAYS]);
	let wdOff = $state('');
	// Card options.
	let daysInColumn = $state(false);
	let cardCovers = $state(false);
	let cardHide = $state<CardField[]>([]);
	let filterSource = $state<Board['filterSource']>(null);
	let dirty = $state(false);
	let saving = $state(false);
	let loadedRev = -1;
	let n = 0;

	function load() {
		const b = space.config.boards[0]!;
		cols = b.columns.map((c) => ({ id: `c${++n}`, name: c.name, min: c.min, max: c.max, chips: c.statuses.filter((s) => space.statuses.some((x) => x.id === s)).map((id) => ({ id })) }));
		const mapped = new Set(b.columns.flatMap((c) => c.statuses));
		unmapped = space.statuses.filter((s) => !mapped.has(s.id)).map((s) => ({ id: s.id }));
		filters = b.customFilters.map((f) => ({ ...f }));
		laneBy = b.swimlanes.by;
		laneQueries = (b.swimlanes.queries ?? []).map((q) => ({ id: `lq${++n}`, name: q.name, query: q.query }));
		kanbanBacklog = b.kanbanBacklog;
		hideDays = b.hideDoneAfterDays ?? 14;
		parallel = !!b.parallelSprints;
		boardQuery = b.filter;
		cardFields = [...b.card.fields];
		colorBy = b.card.colorBy;
		colorQueries = (b.card.colors ?? []).map((c) => ({ id: `cq${++n}`, query: c.query, color: c.color }));
		const wd = space.config.workingDays;
		wdOn = !!wd;
		wdDays = wd ? [...wd.weekdays] : [...DEFAULT_WEEKDAYS];
		wdOff = (wd?.nonWorking ?? []).join('\n');
		daysInColumn = !!b.daysInColumn;
		cardCovers = !!b.cardCovers;
		cardHide = [...(b.view?.hide ?? [])];
		filterSource = b.filterSource ?? null;
		dirty = false;
		loadedRev = space.config.rev;
	}
	$effect(() => {
		if (space.config.rev !== loadedRev && !dirty) load();
	});
	// Keep new statuses visible in the unmapped panel.
	$effect(() => {
		const statuses = space.statuses;
		untrack(() => {
			const known = new Set([...cols.flatMap((c) => c.chips.map((x) => x.id)), ...unmapped.map((x) => x.id)]);
			const missing = statuses.filter((s) => !known.has(s.id));
			if (missing.length) unmapped = [...unmapped, ...missing.map((s) => ({ id: s.id }))];
		});
	});
	let rendered = $state(0);
	$effect(() => {
		void cols;
		void unmapped;
		tick().then(() => rendered++);
	});

	const statusOf = (id: string) => space.statuses.find((s) => s.id === id);
	const changed = () => (dirty = true);

	function colsConsider(e: CustomEvent<DndEvent<Col>>) {
		cols = e.detail.items;
	}
	function colsFinalize(e: CustomEvent<DndEvent<Col>>) {
		cols = e.detail.items;
		changed();
	}
	function chipsEvent(ci: number, e: CustomEvent<DndEvent<Chip>>, final: boolean) {
		cols = cols.map((c, i) => (i === ci ? { ...c, chips: e.detail.items } : c));
		if (final) changed();
	}
	function unmappedEvent(e: CustomEvent<DndEvent<Chip>>, final: boolean) {
		unmapped = e.detail.items;
		if (final) changed();
	}
	function addColumn() {
		cols = [...cols, { id: `c${++n}`, name: 'New column', min: null, max: null, chips: [] }];
		changed();
	}
	function removeColumn(ci: number) {
		const c = cols[ci]!;
		unmapped = [...unmapped, ...c.chips];
		cols = cols.filter((_, i) => i !== ci);
		changed();
	}
	function setCol(ci: number, p: Partial<Col>) {
		cols = cols.map((c, i) => (i === ci ? { ...c, ...p } : c));
		changed();
	}
	const num = (v: string) => (v === '' ? null : Math.max(0, Math.floor(Number(v))));

	const problems = $derived.by(() => {
		const out: string[] = [];
		if (!cols.length) out.push('Add at least one column.');
		for (const c of cols) {
			if (!c.name.trim()) out.push('Every column needs a name.');
			if (c.min != null && c.max != null && c.min > c.max) out.push(`${c.name}: the minimum is above the maximum.`);
		}
		if (new Set(cols.map((c) => c.name.trim().toLowerCase())).size !== cols.length) out.push('Column names must be different.');
		for (const f of filters) if (!f.name.trim() || !f.query.trim()) out.push('Every quick filter needs a name and a query.');
		for (const f of filters) if (f.query.trim() && ctx.space && queryProblem(f.query, ctx.space)) out.push(`Quick filter "${f.name || 'untitled'}" has a query error.`);
		if (boardQuery.trim() && ctx.space && queryProblem(boardQuery, ctx.space)) out.push('The board query has an error.');
		for (const c of colorQueries) if (!c.query.trim() || (ctx.space && queryProblem(c.query, ctx.space))) out.push('Every card colour needs a valid query.');
		if (wdOn && !wdDays.length) out.push('Pick at least one working weekday.');
		const badDates = parseDates(wdOff).bad;
		if (wdOn && badDates.length) out.push(`Non-working dates must look like 2026-12-25 (${badDates.slice(0, 3).join(', ')}).`);
		if (laneBy === 'query' && !laneQueries.length) out.push('Add at least one lane query, or group lanes another way.');
		for (const q of laneQueries) if (!q.name.trim() || !q.query.trim()) out.push('Every lane needs a name and a query.');
		for (const q of laneQueries) if (q.query.trim() && ctx.space && queryProblem(q.query, ctx.space)) out.push(`Lane "${q.name || 'untitled'}" has a query error.`);
		return [...new Set(out)];
	});

	async function save() {
		if (!ctx.sid || problems.length) return;
		saving = true;
		const board = space.config.boards[0]!;
		const next: Board = {
			...board,
			columns: cols.map((c) => ({ name: c.name.trim(), statuses: c.chips.map((x) => x.id), min: c.min, max: c.max })),
			customFilters: filters.map((f) => ({ ...f, name: f.name.trim(), query: f.query.trim() })),
			swimlanes: { by: laneBy, queries: laneQueries.map((q) => ({ name: q.name.trim(), query: q.query.trim() })) },
			kanbanBacklog,
			hideDoneAfterDays: Math.max(0, Math.floor(Number(hideDays) || 0)),
			parallelSprints: parallel,
			filter: boardQuery.trim(),
			daysInColumn,
			cardCovers,
			filterSource: filterSource && boardQuery.trim() ? filterSource : null,
			card: { fields: cardFields, colorBy, colors: colorQueries.map((c) => ({ query: c.query.trim(), color: c.color })) }
		};
		// Hidden default fields are part of the board's saved view (also saved from the board's View menu).
		const view = { ...(board.view ?? {}), hide: CARD_DEFAULT_FIELDS.filter((f) => cardHide.includes(f)) };
		if (!view.hide.length) delete (view as { hide?: unknown }).hide;
		if (Object.keys(view).length) next.view = view;
		else delete next.view;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid: ctx.sid }, body: { rev: space.config.rev, patch: { boards: [next, ...space.config.boards.slice(1)], ...workingDaysPatch() } } });
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(ctx.sid) });
			toast('Board settings saved', 'success');
		} catch (e) {
			if (e instanceof ApiRequestError && e.status === 409)
				toast('Someone else changed these settings. Reload to see their version.', 'error', { label: 'Reload', run: () => { dirty = false; qc.invalidateQueries({ queryKey: qk.space(ctx.sid!) }); } });
			else toastError(e, 'Could not save');
		} finally {
			saving = false;
		}
	}

	/** Only send `workingDays` when it changed, so saving the board never rewrites it by accident. */
	function workingDaysPatch() {
		const next = wdOn ? { weekdays: [...wdDays].sort((a, b) => a - b), nonWorking: parseDates(wdOff).dates } : undefined;
		const cur = space.config.workingDays;
		if (JSON.stringify(next ?? null) === JSON.stringify(cur ?? null)) return {};
		return { workingDays: next };
	}
	function toggleWeekday(d: number, on: boolean) {
		wdDays = on ? [...new Set([...wdDays, d])] : wdDays.filter((x) => x !== d);
		changed();
	}

	/* statuses */
	let newName = $state('');
	let newCat = $state<StatusCategory>('todo');
	let deleting = $state<StatusOption | null>(null);
	let moveTo = $state('');
	let renaming = $state<Record<string, string>>({});

	async function putStatuses(options: StatusInput[], moves: Record<string, string> = {}) {
		if (!ctx.sid) return false;
		return !!(await writeStatuses(qc, ctx.sid, options, moves));
	}
	async function createStatus(e: SubmitEvent) {
		e.preventDefault();
		const name = newName.trim();
		if (!name) return;
		if (space.statuses.some((s) => s.name.toLowerCase() === name.toLowerCase())) return toast(`There is already a status called ${name}`, 'error');
		const color = newCat === 'done' ? 'GREEN' : newCat === 'inprogress' ? 'BLUE' : 'GRAY';
		if (await putStatuses([...space.statuses, { name, category: newCat, color }])) {
			newName = '';
			toast(`${name} created. Drag it into a column to show it on the board.`, 'success');
		}
	}
	async function renameStatus(s: StatusOption) {
		const name = renaming[s.id]?.trim();
		delete renaming[s.id];
		if (!name || name === s.name) return;
		await putStatuses(space.statuses.map((x) => (x.id === s.id ? { ...x, name } : x)));
	}
	async function confirmDelete() {
		const s = deleting;
		if (!s) return;
		if (space.statuses.length <= 1) return toast('A space needs at least one status.', 'error');
		const ok = await putStatuses(space.statuses.filter((x) => x.id !== s.id), moveTo ? { [s.id]: moveTo } : {});
		if (ok) {
			cols = cols.map((c) => ({ ...c, chips: c.chips.filter((x) => x.id !== s.id) }));
			unmapped = unmapped.filter((x) => x.id !== s.id);
			deleting = null;
			toast(`${s.name} deleted`);
		}
	}
	const countIn = (id: string) => (ctx.items ?? []).filter((i) => i.statusId === id).length;

	/* board scope from a saved filter */
	const filtersQ = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), staleTime: 60_000 }));
	// Query filters only: board filters (`?assignee=...`) are URL params, not a query.
	const savedFilters = $derived((filtersQ.data?.filters ?? []).filter((f) => !isBoardFilter(f) && (!f.spaceId || f.spaceId === ctx.sid)));
	function useSavedFilter(id: string) {
		const f = savedFilters.find((x) => x.id === id);
		if (!f) {
			filterSource = null;
			changed();
			return;
		}
		boardQuery = f.query;
		filterSource = { id: f.id, name: f.name };
		changed();
	}
	// "Create board from this filter" on the Filters page opens this page with `?fromFilter=<id>`.
	let fromFilterDone = '';
	$effect(() => {
		const id = page.url.searchParams.get('fromFilter');
		if (!id || fromFilterDone === id || !savedFilters.length || loadedRev < 0) return;
		fromFilterDone = id;
		untrack(() => {
			if (!savedFilters.some((f) => f.id === id)) return toast('That saved filter is not in this space', 'error');
			useSavedFilter(id);
			toast('Board query taken from the saved filter. Save changes to keep it.');
			tick().then(() => document.getElementById('bq-h')?.scrollIntoView({ block: 'start' }));
		});
	});

	/* copy this board's settings into another space (inventory 49) */
	const spacesQ = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const others = $derived((spacesQ.data?.spaces ?? []).filter((x) => x.id !== ctx.sid));
	let copyOpen = $state(false);
	let copyTo = $state('');
	async function copySettings() {
		const target = others.find((x) => x.id === copyTo);
		if (!target) return;
		try {
			const detail = await fetchSpace(target.id);
			const { board, unmatched } = copyBoardTo(space.config.boards[0]!, space.statuses, detail.statuses, detail.config.boards[0]);
			await api('PATCH /spaces/:sid/config', { params: { sid: target.id }, body: { rev: detail.config.rev, patch: { boards: [board, ...detail.config.boards.slice(1)] } } });
			await qc.invalidateQueries({ queryKey: qk.space(target.id) });
			copyOpen = false;
			toast(`Board settings copied to ${target.name}${unmatched.length ? `. No status called ${unmatched.join(', ')} there, so those stay unmapped.` : ''}`, 'success');
		} catch (e) {
			if (e instanceof ApiRequestError && e.status === 403) toast(`Only admins of ${target.name} can change its board.`, 'error');
			else toastError(e, 'Could not copy the settings');
		}
	}
</script>

<svelte:head><title>Board settings · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pb-16 max-sm:px-4">
	<div class="settings-head" class:pinned={dirty}>
		<h1>Board settings</h1>
		<p class="settings-desc">Columns, statuses, quick filters, cards and swimlanes for the {space.name} board.</p>
		{#if admin}
			<span class="settings-actions">
				{#if others.length}<button class="btn btn-subtle" onclick={() => { copyTo = others[0]?.id ?? ''; copyOpen = true; }}>Copy to another space</button>{/if}
				{#if dirty}<span class="text-sm text-muted">Unsaved changes</span>
					<button class="btn btn-subtle" onclick={load}>Discard</button>{/if}
				<button class="btn btn-primary" disabled={!dirty || saving || problems.length > 0} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
			</span>
		{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change these settings. You can look at them here.</p>
	{/if}
	{#if problems.length && dirty}
		<ul class="mb-4 rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text" role="alert">{#each problems as p (p)}<li>{p}</li>{/each}</ul>
	{/if}

	<section class="settings-wide mb-8">
		<div class="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2">
			<div class="min-w-0 flex-1">
				<h2 class="mb-1 text-md">Columns</h2>
				<p class="max-w-2xl text-sm text-muted">Drag columns to reorder them and statuses to map them. A card dropped on a column gets its first status.</p>
			</div>
			{#if admin}<button class="btn btn-secondary btn-sm" onclick={addColumn}><Plus size={14} /> Add column</button>{/if}
		</div>
		<div class="flex flex-col gap-3">
		<div class="min-w-0 overflow-x-auto pb-2">
			<div
				class="flex w-max items-start gap-3"
				use:dndzone={{ items: cols, type: 'column', flipDurationMs: rendered >= 0 ? 150 : 0, dragDisabled: !admin, dropTargetStyle: {} }}
				onconsider={colsConsider}
				onfinalize={colsFinalize}
			>
				{#each cols as c, ci (c.id)}
					<div class="w-column shrink-0 rounded-md border border-line bg-sunken p-3" aria-label={`Column ${c.name}`}>
						<div class="mb-2 flex items-center gap-1">
							{#if admin}<GripVertical size={16} class="-ml-1 shrink-0 cursor-grab text-muted" aria-hidden="true" />{/if}
							<input class="input min-w-0 font-semibold" aria-label="Column name" title={c.name} value={c.name} disabled={!admin} oninput={(e) => setCol(ci, { name: (e.currentTarget as HTMLInputElement).value })} />
							{#if admin}<button class="icon-btn shrink-0" aria-label={`Delete column ${c.name}`} onclick={() => removeColumn(ci)}><Trash2 size={16} /></button>{/if}
						</div>
						<div class="mb-2 grid grid-cols-2 gap-3">
							<label class="block"><span class="field-label">Min</span><input class="input tabular-nums" type="number" min="0" placeholder="None" value={c.min ?? ''} disabled={!admin} oninput={(e) => setCol(ci, { min: num((e.currentTarget as HTMLInputElement).value) })} /></label>
							<label class="block"><span class="field-label">Max</span><input class="input tabular-nums" type="number" min="0" placeholder="None" value={c.max ?? ''} disabled={!admin} oninput={(e) => setCol(ci, { max: num((e.currentTarget as HTMLInputElement).value) })} /></label>
						</div>
						<div
							class="flex min-h-12 flex-col gap-1 rounded-sm border border-dashed border-line-strong p-1"
							use:dndzone={{ items: c.chips, type: 'status', flipDurationMs: rendered >= 0 ? 120 : 0, dragDisabled: !admin, dropTargetStyle: {}, dropTargetClasses: ['chip-over'] }}
							onconsider={(e) => chipsEvent(ci, e, false)}
							onfinalize={(e) => chipsEvent(ci, e, true)}
						>
							{#each c.chips as ch (ch.id)}
								{@const used = statusTypesText(space.config, ch.id)}
								<div class="flex flex-col rounded-sm bg-raised px-2 py-1 shadow-raised">
									<span class="flex items-center justify-between">
										<StatusLozenge status={statusOf(ch.id)} />
										<span class="text-xs text-muted">{countIn(ch.id)}</span>
									</span>
									{#if used}<span class="truncate text-xs text-muted" title={`Used by: ${used}`} data-testid="status-types">Used by: {used}</span>{/if}
								</div>
							{/each}
						</div>
						{#if !c.chips.length}<p class="mt-1 text-xs text-muted">No statuses: this column will stay empty.</p>{/if}
					</div>
				{/each}
			</div>
		</div>
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-dashed border-line-strong px-3 py-2">
				<h3 class="text-sm font-semibold whitespace-nowrap">Unmapped statuses</h3>
				<div
					class="flex min-h-9 min-w-52 flex-1 flex-wrap items-center gap-2 rounded-sm p-1"
					use:dndzone={{ items: unmapped, type: 'status', flipDurationMs: rendered >= 0 ? 120 : 0, dragDisabled: !admin, dropTargetStyle: {}, dropTargetClasses: ['chip-over'] }}
					onconsider={(e) => unmappedEvent(e, false)}
					onfinalize={(e) => unmappedEvent(e, true)}
				>
						{#each unmapped as ch (ch.id)}
						{@const used = statusTypesText(space.config, ch.id)}
						<div class="flex w-52 flex-col rounded-sm bg-raised px-2 py-1 shadow-raised">
							<span class="flex items-center justify-between">
								<StatusLozenge status={statusOf(ch.id)} />
								<span class="text-xs text-muted">{countIn(ch.id)}</span>
							</span>
							{#if used}<span class="truncate text-xs text-muted" title={`Used by: ${used}`} data-testid="status-types">Used by: {used}</span>{/if}
						</div>
					{/each}
				</div>
				<p class="basis-full text-xs text-muted">Items with these statuses are not shown on the board.</p>
			</div>
		</div>
	</section>

	<section class="mb-8 max-w-2xl scroll-mt-16" id="statuses">
		<h2 class="mb-1 text-md">Statuses</h2>
		<p class="mb-3 text-sm text-muted">Statuses are the options of the GitHub Project's Status field. Changes here apply at once.</p>
		<ul class="mb-3 divide-y divide-line rounded-md border border-line">
			{#each space.statuses as s (s.id)}
				<li class="flex items-center gap-2 px-3 py-2">
					{#if admin && renaming[s.id] !== undefined}
						<!-- svelte-ignore a11y_autofocus -->
						<input class="input h-7" aria-label={`New name for ${s.name}`} bind:value={renaming[s.id]} autofocus onblur={() => renameStatus(s)} onkeydown={(e) => { if (e.key === 'Enter') renameStatus(s); if (e.key === 'Escape') delete renaming[s.id]; }} />
					{:else}
						<StatusLozenge status={s} />
						<span class="text-xs text-muted">{s.category === 'todo' ? 'To do' : s.category === 'inprogress' ? 'In progress' : 'Done'} · {countIn(s.id)} items</span>
					{/if}
					{#if admin}
						<span class="ml-auto flex gap-1">
							<button class="btn btn-subtle btn-sm" onclick={() => (renaming[s.id] = s.name)}>Rename</button>
							<button class="btn btn-subtle btn-sm text-danger-text" onclick={() => { deleting = s; moveTo = space.statuses.find((x) => x.id !== s.id)?.id ?? ''; }}>Delete</button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>
		{#if deleting}
			<div class="mb-3 rounded-md border border-danger p-3" role="alertdialog" aria-label={`Delete ${deleting.name}`}>
				<p class="mb-2">Delete <strong>{deleting.name}</strong>? {countIn(deleting.id)} items have this status.</p>
				<label class="mb-3 block">
					<span class="field-label">Move its items to</span>
					<select class="input" bind:value={moveTo}>
						{#each space.statuses.filter((x) => x.id !== deleting!.id) as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
					</select>
				</label>
				<div class="flex gap-2">
					<button class="btn btn-danger" onclick={confirmDelete}>Delete status</button>
					<button class="btn btn-subtle" onclick={() => (deleting = null)}>Cancel</button>
				</div>
			</div>
		{/if}
		{#if admin}
			<form class="flex flex-wrap items-end gap-2" onsubmit={createStatus}>
				<label class="flex-1"><span class="field-label">New status</span><input class="input" bind:value={newName} placeholder="Ready for release" /></label>
				<label><span class="field-label">Category</span>
					<select class="input" bind:value={newCat}>
						<option value="todo">To do</option>
						<option value="inprogress">In progress</option>
						<option value="done">Done</option>
					</select>
				</label>
				<button class="btn btn-secondary" disabled={!newName.trim()}>Create status</button>
			</form>
		{/if}
	</section>

	<section class="max-w-2xl">
		<div class="mb-1 flex items-center">
			<h2 class="text-md">Quick filters</h2>
			{#if admin}<button class="btn btn-secondary btn-sm ml-auto" onclick={() => { filters.push({ id: `cf${Date.now().toString(36)}`, name: '', query: '' }); changed(); }}><Plus size={14} /> Add quick filter</button>{/if}
		</div>
		<p class="mb-3 text-sm text-muted">Buttons on the board and backlog filter bar. Queries look like <code class="rounded-xs bg-code-bg px-1 font-mono text-xs">type = Bug AND priority in (High, Highest)</code>.</p>
		<ul class="flex flex-col gap-3">
			{#each filters as f, i (f.id)}
				<li class="grid grid-cols-[1fr_2fr_auto] gap-2 rounded-md border border-line p-2 max-sm:grid-cols-1">
					<input class="input" aria-label="Filter name" placeholder="Name" bind:value={f.name} disabled={!admin} oninput={changed} />
					<QueryInput bind:value={f.query} ctx={qctx} problem={ctx.space ? queryProblem(f.query, ctx.space, ui.me?.user.login) : null} label="Filter query" placeholder="assignee = currentUser()" disabled={!admin} oninput={changed} />
					{#if admin}<button class="icon-btn" aria-label={`Delete quick filter ${f.name}`} onclick={() => { filters.splice(i, 1); changed(); }}><Trash2 size={16} /></button>{/if}
					<input class="input col-span-full text-sm" aria-label="Filter description" placeholder="Description (optional)" bind:value={f.description} disabled={!admin} oninput={changed} />
				</li>
			{:else}
				<li class="text-sm text-muted">No quick filters yet.</li>
			{/each}
		</ul>
	</section>

	<section class="mt-8 max-w-2xl" aria-labelledby="board-opts-h">
		<h2 id="board-opts-h" class="mb-2 text-md">{space.config.boards[0]?.type === 'kanban' ? 'Kanban options' : 'Sprint options'}</h2>
		{#if space.config.boards[0]?.type === 'kanban'}
			<label class="mb-2 flex items-start gap-2 text-sm"><input type="checkbox" bind:checked={kanbanBacklog} disabled={!admin} onchange={changed} />
				<span>Use a backlog<span class="block text-muted">The first column moves to a Backlog page, with a "Selected for development" list to pick work for the board.</span></span></label>
			<label class="flex flex-wrap items-center gap-2 text-sm">Hide done items older than
				<input class="input h-8 w-20" type="number" min="0" aria-label="Days before done items leave the board" bind:value={hideDays} disabled={!admin} oninput={changed} /> days (0 keeps them all)</label>
		{:else}
			<label class="flex items-start gap-2 text-sm"><input type="checkbox" bind:checked={parallel} disabled={!admin} onchange={changed} />
				<span>Allow parallel sprints<span class="block text-muted">Several sprints can be active at once. The board shows a sprint picker.</span></span></label>
		{/if}
	</section>

	<section class="mt-8 max-w-2xl" aria-labelledby="wd-h" data-testid="working-days">
		<h2 id="wd-h" class="mb-1 text-md">Working days</h2>
		<p class="mb-2 text-sm text-muted">The sprint burndown, cycle time and days remaining on the board and sprint headers count only these days. This is a space setting: it applies to every report in {space.name}.</p>
		<label class="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={wdOn} disabled={!admin} onchange={changed} data-testid="wd-on" /> Count working days only</label>
		{#if wdOn}
			<fieldset class="mb-3 flex flex-wrap gap-3 text-sm" disabled={!admin}>
				<legend class="mb-1 text-sm font-semibold">Working weekdays</legend>
				{#each [1, 2, 3, 4, 5, 6, 0] as d (d)}
					<label class="flex items-center gap-1.5"><input type="checkbox" checked={wdDays.includes(d)} onchange={(e) => toggleWeekday(d, e.currentTarget.checked)} />{WEEKDAY_NAMES[d]}</label>
				{/each}
			</fieldset>
			<label class="block text-sm"><span class="field-label">Non-working dates (holidays)</span>
				<textarea class="input min-h-20 font-mono text-sm" placeholder="2026-12-25&#10;2027-01-01" bind:value={wdOff} disabled={!admin} oninput={changed} data-testid="wd-off"></textarea>
				<span class="text-xs text-muted">One date per line, or separated by commas.</span>
			</label>
		{/if}
	</section>

	<section class="mt-8 max-w-2xl" aria-labelledby="bq-h">
		<h2 id="bq-h" class="mb-1 text-md">Board query</h2>
		<p class="mb-2 text-sm text-muted">Only items that match this query show on the board. Leave it empty to show every item.</p>
		{#if admin && savedFilters.length}
			<label class="mb-2 flex flex-wrap items-center gap-2 text-sm">Use a saved filter
				<select class="input h-8 w-auto" value={filterSource?.id ?? ''} onchange={(e) => useSavedFilter(e.currentTarget.value)} data-testid="board-saved-filter">
					<option value="">None (type a query)</option>
					{#each savedFilters as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
				</select>
			</label>
		{/if}
		{#if filterSource && boardQuery.trim()}<p class="mb-2 text-sm" data-testid="board-filter-source">Board scope from the saved filter <b>{filterSource.name}</b>. Editing the query below keeps it as a copy.</p>{/if}
		<QueryInput bind:value={boardQuery} ctx={qctx} problem={ctx.space && boardQuery.trim() ? queryProblem(boardQuery, ctx.space, ui.me?.user.login) : null} label="Board query" placeholder="labels = frontend" disabled={!admin} oninput={() => { changed(); if (filterSource && savedFilters.find((f) => f.id === filterSource!.id)?.query !== boardQuery.trim()) filterSource = null; }} />
	</section>

	<section class="mt-8 max-w-2xl" aria-labelledby="cards-h">
		<h2 id="cards-h" class="mb-1 text-md">Cards</h2>
		<p class="mb-2 text-sm text-muted">Extra fields shown on every card, and how cards are coloured.</p>
		<fieldset class="mb-3 flex flex-wrap gap-4 text-sm" disabled={!admin}>
			<legend class="mb-1 text-sm font-semibold">Extra fields</legend>
			{#each cardFieldChoices as f (f.id)}
				<label class="flex items-center gap-1.5"><input type="checkbox" checked={cardFields.includes(f.id)} onchange={(e) => { cardFields = e.currentTarget.checked ? [...cardFields, f.id] : cardFields.filter((x) => x !== f.id); changed(); }} />{f.label}</label>
			{/each}
		</fieldset>
		<fieldset class="mb-3 flex flex-wrap gap-4 text-sm" disabled={!admin}>
			<legend class="mb-1 text-sm font-semibold">Default fields shown</legend>
			{#each CARD_DEFAULT_FIELDS as f (f)}
				<label class="flex items-center gap-1.5"><input type="checkbox" checked={!cardHide.includes(f)} onchange={(e) => { cardHide = e.currentTarget.checked ? cardHide.filter((x) => x !== f) : [...cardHide, f]; changed(); }} />{CARD_FIELD_LABELS[f]}</label>
			{/each}
		</fieldset>
		<fieldset class="mb-3 flex flex-col gap-2 text-sm" disabled={!admin}>
			<legend class="mb-1 text-sm font-semibold">Card extras</legend>
			<label class="flex items-start gap-2"><input type="checkbox" bind:checked={daysInColumn} onchange={changed} data-testid="opt-days-in-column" />
				<span>Days in column<span class="block text-muted">Dots on each card for the days it has spent in its column, read from the status history of the cards on the board.</span></span></label>
			<label class="flex items-start gap-2"><input type="checkbox" bind:checked={cardCovers} onchange={changed} data-testid="opt-card-covers" />
				<span>Card covers<span class="block text-muted">When an item has no cover picked, its first image attachment shows at the top of its card. Covers people pick from a card's menu always show. Images load as cards scroll into view.</span></span></label>
		</fieldset>
		<label class="mb-2 flex items-center gap-2 text-sm">Colour cards by
			<select class="input h-8 w-auto" bind:value={colorBy} disabled={!admin} onchange={changed}>{#each COLOR_BY as c (c.id)}<option value={c.id}>{c.label}</option>{/each}</select>
		</label>
		{#if colorBy === 'query'}
			<ul class="flex flex-col gap-2">
				{#each colorQueries as c, i (c.id)}
					<li class="grid grid-cols-[auto_1fr_auto] items-center gap-2">
						<input type="color" aria-label="Card colour" bind:value={c.color} disabled={!admin} oninput={changed} />
						<QueryInput bind:value={c.query} ctx={qctx} problem={ctx.space && c.query.trim() ? queryProblem(c.query, ctx.space, ui.me?.user.login) : null} label="Colour query" placeholder="type = Bug" disabled={!admin} oninput={changed} />
						{#if admin}<button class="icon-btn" aria-label="Delete colour" onclick={() => { colorQueries.splice(i, 1); changed(); }}><Trash2 size={16} /></button>{/if}
					</li>
				{/each}
			</ul>
			{#if admin}<button class="btn btn-secondary btn-sm mt-2" onclick={() => { colorQueries.push({ id: `cq${++n}`, query: '', color: '#e8590c' }); changed(); }}><Plus size={14} /> Add colour</button>{/if}
		{/if}
	</section>

	<section class="mt-8" aria-labelledby="lanes-h">
		<div class="mb-2 flex items-center gap-2">
			<h2 id="lanes-h" class="text-md">Swimlanes</h2>
		</div>
		<p class="mb-3 text-sm text-muted">Split the board into horizontal lanes. People can still pick another grouping from the board for their own view.</p>
		<fieldset class="mb-3 flex flex-wrap gap-4 text-sm" disabled={!admin}>
			<legend class="sr-only">Group lanes by</legend>
				{#each [['none', 'No lanes'], ['assignee', 'Assignee'], ['epic', 'Epic'], ['priority', 'Priority'], ['type', 'Work type'], ['label', 'Label'], ['query', 'Queries']] as [v, l] (v)}
				<label class="flex items-center gap-1.5"><input type="radio" name="laneBy" value={v} checked={laneBy === v} onchange={() => { laneBy = v as Board['swimlanes']['by']; changed(); }} />{l}</label>
			{/each}
		</fieldset>
		{#if laneBy === 'query' || laneQueries.length}
			<p class="mb-2 text-sm text-muted">Each card goes into the first lane whose query matches it. Cards that match none go into an "Everything else" lane at the bottom.</p>
			<ul class="flex flex-col gap-2">
				{#each laneQueries as q, i (q.id)}
					<li class="grid grid-cols-[1fr_2fr_auto] gap-2 rounded-md border border-line p-2 max-sm:grid-cols-1">
						<input class="input" aria-label="Lane name" placeholder="Lane name" bind:value={q.name} disabled={!admin} oninput={changed} />
						<QueryInput bind:value={q.query} ctx={qctx} problem={ctx.space ? queryProblem(q.query, ctx.space, ui.me?.user.login) : null} label="Lane query" placeholder="priority in (Highest, High)" disabled={!admin} oninput={changed} />
						{#if admin}<button class="icon-btn" aria-label={`Delete lane ${q.name}`} onclick={() => { laneQueries.splice(i, 1); changed(); }}><Trash2 size={16} /></button>{/if}
					</li>
				{/each}
			</ul>
			{#if admin}<button class="btn btn-secondary btn-sm mt-2" onclick={() => { laneQueries.push({ id: `lq${++n}`, name: '', query: '' }); changed(); }}><Plus size={14} /> Add lane</button>{/if}
		{/if}
	</section>
</div>

<Modal bind:open={copyOpen} title="Copy board settings">
	<p class="mb-3">Copy columns (matched by status name), swimlanes, quick filters, card layout, board query and options from {space.name} to another space's board. Save your changes here first.</p>
	<label class="flex flex-col gap-1 text-sm">Space
		<select class="input" bind:value={copyTo}>{#each others as o (o.id)}<option value={o.id}>{o.name}</option>{/each}</select>
	</label>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (copyOpen = false)}>Cancel</button>
		<button class="btn btn-primary" disabled={!copyTo} onclick={copySettings}>Copy settings</button>
	{/snippet}
</Modal>

<style>
	:global(.chip-over) {
		outline: 2px dashed var(--ba-drop-border);
		background: var(--ba-drop-bg);
	}
</style>
