<!-- S06: backlog. Sprint containers, the backlog, drag to plan and rank, multi-select with a bulk bar. -->
<script lang="ts">
	import type { Item, Sprint } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { tick } from 'svelte';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { SvelteSet } from 'svelte/reactivity';
	import { DRAG_MS, PIN_MS, addPin, applyPins, hitContainer, prefersReducedMotion, trackPointer, type Pin } from '$lib/board/drag';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { addDays, afterItemIdFor, byPosition, fmtDate, sprintEnd, todayIso } from '$lib/board';
	import { decodeFilter } from '$lib/filterUrl';
	import { applyFilter } from '$lib/filters/apply';
	import FilterBar from '$lib/filters/FilterBar.svelte';
	import Row from '$lib/backlog/Row.svelte';
	import BulkBar from '$lib/backlog/BulkBar.svelte';
	import ItemPanel from '$lib/item/ItemPanel.svelte';
	import { stepItem } from '$lib/item/jk';
	import SprintDialog from '$lib/sprint/SprintDialog.svelte';
	import CompleteSprintDialog from '$lib/sprint/CompleteSprintDialog.svelte';
	import Menu from '$lib/ui/Menu.svelte';
	import { positionBetween } from '$lib/item/actions';
	import { optimisticItem } from '$lib/optimistic';
	import { newRequestId, qk, replaceItem } from '$lib/queries';
	import { getSpaceCtx, ui } from '$lib/ui.svelte';
	import { toastError } from '$lib/toast.svelte';
	import { ChevronDown, ChevronRight, Ellipsis, Plus } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const me = $derived(ui.me?.user.login);
	const filter = $derived(decodeFilter(page.url.searchParams));
	const scope = $derived((ctx.items ?? []).filter((i) => i.type !== 'Epic' && i.type !== 'Subtask'));
	const visible = $derived(applyFilter(scope, filter, space, me));
	const epics = $derived(new Map((ctx.items ?? []).filter((i) => i.type === 'Epic').map((e) => [e.id, e])));
	const sprints = $derived(
		space.sprints
			.filter((s) => s.state !== 'closed')
			.sort((a, b) => (a.state === 'active' ? -1 : b.state === 'active' ? 1 : a.startDate.localeCompare(b.startDate)))
	);
	const hasActive = $derived(sprints.some((s) => s.state === 'active'));
	const containers = $derived([...sprints.map((s) => ({ id: s.id, sprint: s as Sprint | undefined })), { id: 'backlog', sprint: undefined as Sprint | undefined }]);

	type DItem = Item & { isDndShadowItem?: boolean };
	let lists = $state.raw<Record<string, DItem[]>>({});
	let dragging = $state(false);
	function compute(): Record<string, DItem[]> {
		const out: Record<string, DItem[]> = {};
		for (const c of containers) out[c.id] = [];
		const ids = new Set(sprints.map((s) => s.id));
		for (const it of [...visible].sort(byPosition)) {
			const k = it.sprintId && ids.has(it.sprintId) ? it.sprintId : it.sprintId ? null : 'backlog';
			if (k) out[k]!.push(it);
		}
		return out;
	}
	// A drop stays where it was dropped until the server's order has landed (see $lib/board/drag).
	let pins = $state.raw<Pin[]>([]);
	$effect(() => {
		const next = applyPins(compute(), pins);
		if (!dragging) lists = next;
	});
	// Calm drags: only the sprint or backlog under the pointer lights up; reduced motion turns animations off.
	const motion = !prefersReducedMotion();
	const flipMs = motion ? DRAG_MS : 0;
	let hoverBox = $state<string | null>(null);
	let stopTrack: (() => void) | undefined;
	const lift = (el?: HTMLElement) => el?.classList.add('drag-lift');
	// Re-run svelte-dnd-action's setup after new rows render (it wires listeners on existing children only).
	let rendered = $state(0);
	$effect(() => {
		void lists;
		tick().then(() => rendered++);
	});
	const totals = (sprintId: string | null) => {
		const all = scope.filter((i) => (sprintId ? i.sprintId === sprintId : !i.sprintId));
		// Jira's sprint header shows story points per status category: to do, in progress, done.
		const cat = (i: Item) => space.statuses.find((s) => s.id === i.statusId)?.category ?? 'todo';
		const pts = (c: string) => all.filter((i) => cat(i) === c).reduce((n, i) => n + (i.points ?? 0), 0);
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

	/* drag and drop */
	function consider(cid: string, e: CustomEvent<DndEvent<DItem>>) {
		if (!stopTrack) stopTrack = trackPointer((x, y) => (hoverBox = hitContainer(x, y)?.key ?? null));
		dragging = true;
		lists = { ...lists, [cid]: e.detail.items };
	}
	function finalize(cid: string, e: CustomEvent<DndEvent<DItem>>) {
		const list = e.detail.items;
		lists = { ...lists, [cid]: list };
		setTimeout(() => {
			dragging = false;
			stopTrack?.();
			stopTrack = undefined;
			hoverBox = null;
		}, 0);
		const id = e.detail.info.id;
		if (!list.some((x) => x.id === id)) return;
		const item = (ctx.items ?? []).find((x) => x.id === id);
		if (!item || !ctx.sid) return;
		const sprintId = cid === 'backlog' ? null : cid;
		const idx = list.findIndex((x) => x.id === id);
		const after = afterItemIdFor(list, id);
		const before = compute()[cid] ?? [];
		const wasAfter = before.some((x) => x.id === id) ? afterItemIdFor(before, id) : undefined;
		if (sprintId === item.sprintId && wasAfter === after) return;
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
			await api('POST /spaces/:sid/sprints', { params: { sid: ctx.sid }, body: { name: `${space.key} Sprint ${space.sprints.length + 1}`, start, duration: 14 } });
			qc.invalidateQueries({ queryKey: qk.space(ctx.sid) });
		} catch (e) {
			toastError(e, 'Could not create the sprint');
		}
	}
	async function deleteSprint(s: Sprint) {
		if (!ctx.sid || !confirm(`Delete ${s.title}? Its items go back to the backlog.`)) return;
		try {
			await api('DELETE /spaces/:sid/sprints/:spid', { params: { sid: ctx.sid, spid: s.id } });
			qc.invalidateQueries({ queryKey: qk.space(ctx.sid) });
			qc.invalidateQueries({ queryKey: qk.items(ctx.sid) });
		} catch (e) {
			toastError(e, 'Could not delete the sprint');
		}
	}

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
		} catch (e) {
			toastError(e, 'Could not create the item');
			newTitle = title;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && selected.size && !panelItem) selected.clear();
		const next = stepItem(e, flat, panelItem);
		if (next) {
			const sp = new URLSearchParams(page.url.search);
			sp.set('item', String(next.number));
			goto(`?${sp}`, { noScroll: true, keepFocus: true });
		}
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head><title>Backlog · {space.name} · boardapp</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col overflow-auto px-4 pt-3 pb-24 max-sm:px-2">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <span>{space.name}</span></nav>
	<h1 class="text-xl">Backlog</h1>
	<FilterBar {space} items={scope} shown={visible.length} showSprints />

	{#if ctx.itemsLoading}
		<div class="flex flex-col gap-2" aria-busy="true">{#each [1, 2, 3, 4, 5] as i (i)}<div class="skeleton h-10"></div>{/each}</div>
	{:else if ctx.itemsError}
		<div class="rounded-md border border-line p-6">
			<p class="mb-3">We could not load the backlog. {(ctx.itemsError as Error).message}</p>
			<button class="btn btn-secondary" onclick={() => ctx.refetchItems()}>Try again</button>
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			{#each containers as c (c.id)}
				{@const t = totals(c.sprint ? c.id : null)}
				{@const open = !collapsed.has(c.id)}
				<section class="rounded-md bg-sunken p-2" aria-labelledby={`h-${c.id}`}>
					<header class="flex flex-wrap items-center gap-2 px-1 pb-2">
						<button class="icon-btn size-6" aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'} onclick={() => (open ? collapsed.add(c.id) : collapsed.delete(c.id))}>
							{#if open}<ChevronDown size={16} />{:else}<ChevronRight size={16} />{/if}
						</button>
						<h2 id={`h-${c.id}`} class="font-semibold">{c.sprint ? c.sprint.title : 'Backlog'}</h2>
						{#if c.sprint}
							<span class="text-sm text-muted">{fmtDate(c.sprint.startDate)} to {fmtDate(sprintEnd(c.sprint))}</span>
							{#if c.sprint.state === 'active'}<span class="rounded-xs bg-success-subtle px-1.5 text-xs font-semibold text-success-text">Active</span>{/if}
						{/if}
						<span class="text-sm text-muted">({t.count} {t.count === 1 ? 'item' : 'items'})</span>
						<span class="ml-auto flex items-center gap-2">
							<span class="sr-only">{t.points} pts</span>
							<span class="flex gap-1" aria-label={`Story points: ${t.byCat.todo} to do, ${t.byCat.inprogress} in progress, ${t.byCat.done} done`} role="img">
								<span class="min-w-6 rounded-pill bg-btn-secondary px-1.5 text-center text-xs tabular-nums" title="To do (story points)">{t.byCat.todo}</span>
								<span class="min-w-6 rounded-pill bg-accent-subtle px-1.5 text-center text-xs text-link tabular-nums" title="In progress (story points)">{t.byCat.inprogress}</span>
								<span class="min-w-6 rounded-pill bg-success-subtle px-1.5 text-center text-xs text-success-text tabular-nums" title="Done (story points)">{t.byCat.done}</span>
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
											<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); deleteSprint(c.sprint!); }}>Delete sprint</button>
										{/snippet}
									</Menu>
								{/if}
							{/if}
						</span>
					</header>
					{#if c.sprint?.goal && open}<p class="px-2 pb-2 text-sm text-muted">Goal: {c.sprint.goal}</p>{/if}
					{#if open}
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
										/>
									{/if}
								</div>
							{/each}
						</div>
						{#if (lists[c.id] ?? []).length === 0}
							<p class="px-2 py-3 text-center text-sm text-muted">
								{c.sprint ? 'Plan this sprint: drag work here from the backlog.' : 'The backlog is empty. Create work to plan it.'}
							</p>
						{/if}
						{#if ctx.canWrite}
							{#if creatingIn === c.id}
								<form class="mt-1" onsubmit={(e) => { e.preventDefault(); inlineCreate(c.id); }}>
									<!-- svelte-ignore a11y_autofocus -->
									<input class="input" placeholder="What needs doing? Press Enter to add" aria-label="New item title" bind:value={newTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (creatingIn = null)} onblur={() => !newTitle && (creatingIn = null)} />
								</form>
							{:else}
								<button class="btn btn-subtle btn-sm mt-1 text-muted" onclick={() => { creatingIn = c.id; newTitle = ''; }}><Plus size={14} /> Create</button>
							{/if}
						{/if}
					{/if}
				</section>
			{/each}
		</div>
	{/if}
</div>

{#if ctx.sid}
	<BulkBar sid={ctx.sid} {space} {selected} people={[...new Map(scope.flatMap((i) => i.assignees).map((a) => [a.login, a])).values()]} />
{/if}

{#if panelItem && ctx.sid}
	<ItemPanel sid={ctx.sid} item={panelItem} onclose={closePanel} />
{/if}

{#if dialog && ctx.sid}
	<SprintDialog bind:open={dialogOpen} sid={ctx.sid} sprint={dialog.sprint} mode={dialog.mode} itemCount={totals(dialog.sprint.id).count} />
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
