<!--
	Bulk actions for selected items (backlog, list, search): move to sprint, status, priority, assign, send to
	top or bottom, bulk edit labels or assignees with a review step, move to another space, merge into one item
	(MergeDialog, with writers), close as not planned, delete (admins).
	Field changes run through /batch with progress; close and delete run one item at a time.
-->
<script lang="ts">
	const NOTIFY_HINT = "When off, boardapp sends no in-app, push or email notices for these bulk changes. GitHub's own notifications cannot be turned off from here, so GitHub may still notify people itself.";
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { BatchOp, Item, Space, SpaceDetail } from '@boardapp/shared';
	import { isFieldLabel, MAX_MERGE } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import type { SvelteSet } from 'svelte/reactivity';
	import { api, mockServer } from '#lib/api.js';
	import { runBatch, type BatchProgress } from '#lib/batch.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { bulkMoveMapping, mappedMoveOps, moveSummary, planBulkEdit, planOps, sendToOps, writableRepos, type BulkField, type BulkMode } from './bulk';
	import type { MoveMapping } from './bulk';
	import { installMoveMock } from './mock-move';
	import MergeDialog from './MergeDialog.svelte';
	import { scopeChangeWarning, sortOpenSprints } from '#lib/sprint/order.js';
	import { ArrowDownToLine, ArrowUpToLine, Ellipsis, X } from '@lucide/svelte';
	import { rise } from '#lib/ui/motion.js';

	let {
		sid,
		space,
		selected,
		people,
		items = [],
		canDelete = false,
		canMerge = false,
		rank = true,
		ondone
	}: {
		sid: string;
		space: SpaceDetail;
		selected: SvelteSet<string>;
		people: Item['assignees'];
		items?: Item[];
		canDelete?: boolean;
		/** Bulk merge (row 110): needs write access to the space. */
		canMerge?: boolean;
		rank?: boolean;
		/** Called after every bulk change (the search page refetches its results). */
		ondone?: () => void;
	} = $props();
	const qc = useQueryClient();
	if (mockServer) installMoveMock(mockServer);
	const sprints = $derived(sortOpenSprints(space.sprints, space.config.sprints));
	// Work types for bulk change type (inventory 80): the space's levels, Epic and Subtask included.
	const types = $derived(Object.keys(space.config.workTypes.levels));
	function moveTo(v: string) {
		const target = v === 'backlog' ? null : v;
		const w = scopeChangeWarning(space.sprints, items, [...selected], target);
		if (w) toast(w, 'info', undefined, 8000);
		bulk((id) => ({ op: 'field', itemId: id, write: { field: 'sprint', value: target } }), 'Move');
	}
	const chosen = $derived(items.filter((i) => selected.has(i.id)));
	const allLabels = $derived([...new Set(items.flatMap((i) => i.labels.map((l) => l.name)).filter((n) => !isFieldLabel(n)))].sort());

	let progress = $state<BatchProgress | null>(null);
	/** "Send notifications" (row 163): off skips boardapp's own in-app, push and email notices for batch changes. */
	let notify = $state(true);
	async function runOps(ops: BatchOp[], label: string, n = selected.size) {
		if (!ops.length) return;
		try {
			const res = await runBatch(sid, ops, (p) => (progress = p), { notify });
			// The server sends the changed items back: merge them (keeping list positions) and skip the refetch.
			if (res.complete && res.items.length && ops[0]!.op !== 'rank') {
				const byId = new Map(res.items.map((i) => [i.id, i]));
				qc.setQueryData<Item[]>(qk.items(sid), (list) => list?.map((x) => { const v = byId.get(x.id); return v ? { ...v, position: x.position } : x; }));
			} else await qc.invalidateQueries({ queryKey: qk.items(sid) });
			toast(res.failed ? `${label}: ${n - res.failed} done, ${res.failed} failed` : `${label}: ${n} ${n === 1 ? 'item' : 'items'} updated`, res.failed ? 'error' : 'success');
			selected.clear();
		} catch (e) {
			toastError(e, label);
			qc.invalidateQueries({ queryKey: qk.items(sid) });
		} finally {
			progress = null;
			ondone?.();
		}
	}
	const bulk = (make: (id: string) => BatchOp, label: string) => runOps([...selected].map(make), label);
	const sendTo = (where: 'top' | 'bottom') => runOps(sendToOps(items, new Set(selected), where), where === 'top' ? 'Sent to top' : 'Sent to bottom');

	/* close as not planned, delete: one call per item */
	let confirmOpen = $state<'close' | 'delete' | null>(null);
	async function each(kind: 'close' | 'delete' | 'watch' | 'type' | 'parent', value?: string) {
		const ids = [...selected];
		confirmOpen = null;
		let failed = 0;
		progress = { done: 0, total: ids.length, failed: 0, waiting: 0 };
		for (const [i, id] of ids.entries()) {
			try {
				if (kind === 'close') await api('POST /items/:iid/close', { params: { iid: id }, body: { sid, reason: 'not_planned' } });
				else if (kind === 'watch') await api('PUT /items/:iid/watch', { params: { iid: id }, body: { sid } });
				else if (kind === 'type') await api('PATCH /items/:iid', { params: { iid: id }, body: { sid, type: value } });
				else if (kind === 'parent') await setParent(id, value || null);
				else await api('DELETE /items/:iid', { params: { iid: id }, query: { sid } });
			} catch {
				failed++;
			}
			progress = { done: i + 1, total: ids.length, failed, waiting: 0 };
		}
		progress = null;
		await qc.invalidateQueries({ queryKey: qk.items(sid) });
		const what = kind === 'close' ? 'Closed as not planned' : kind === 'watch' ? 'Watching' : kind === 'type' ? `Changed to ${value}` : kind === 'parent' ? (value ? 'Parent set' : 'Parent cleared') : 'Deleted';
		toast(failed ? `${what}: ${ids.length - failed} done, ${failed} failed` : `${what}: ${ids.length} ${ids.length === 1 ? 'item' : 'items'}`, failed ? 'error' : 'success');
		selected.clear();
		ondone?.();
	}

	/* bulk due date and parent, each with a Clear choice (row 161) */
	let dueOpen = $state(false);
	let dueValue = $state('');
	let dueClear = $state(false);
	function applyDue() {
		dueOpen = false;
		const value = dueClear ? null : dueValue || null;
		bulk((id) => ({ op: 'field', itemId: id, write: { field: 'due', value } }), value ? 'Due date' : 'Due date cleared');
	}
	let parentOpen = $state(false);
	let parentValue = $state('');
	let parentChoices = $state<Item[]>([]);
	function openParent() {
		// Epics live outside the backlog's rows, so the choices come from every cached item of the space.
		const all = qc.getQueryData<Item[]>(qk.items(sid)) ?? items;
		const picked = new Set(selected);
		const subtasksOnly = [...picked].every((id) => all.find((x) => x.id === id)?.type === 'Subtask');
		parentChoices = all.filter((x) => !picked.has(x.id) && (subtasksOnly ? x.type !== 'Subtask' : x.type === 'Epic'));
		parentValue = '';
		parentOpen = true;
	}
	async function setParent(id: string, parent: string | null) {
		const all = qc.getQueryData<Item[]>(qk.items(sid)) ?? items;
		const cur = all.find((x) => x.id === id)?.parentId ?? null;
		if (cur === parent) return;
		if (cur) await api('DELETE /items/:iid/children/:cid', { params: { iid: cur, cid: id }, query: { sid } });
		if (parent) await api('POST /items/:iid/children', { params: { iid: parent }, body: { sid, childId: id } });
	}

	/* bulk edit with a review step */
	let editOpen = $state(false);
	let step = $state<'edit' | 'review'>('edit');
	let field = $state<BulkField>('labels');
	let mode = $state<BulkMode>('add');
	let valuesText = $state('');
	const values = $derived(valuesText.split(',').map((v) => v.trim()).filter(Boolean));
	const plan = $derived(planBulkEdit(chosen, field, mode, values, isFieldLabel));
	const MODES: [BulkMode, string][] = [
		['add', 'Add'],
		['remove', 'Find and remove'],
		['replace', 'Replace all with'],
		['clear', 'Remove all']
	];
	function openEdit() {
		step = 'edit';
		valuesText = '';
		editOpen = true;
	}
	async function applyEdit() {
		const ops = planOps(plan, field);
		editOpen = false;
		await runOps(ops, field === 'labels' ? 'Labels' : 'Assignees', plan.length);
	}
	let moreOpen = $state(false);
	let mergeOpen = $state(false);
	let mergeItems = $state<Item[]>([]);
	function openMerge() {
		// Keep the list order; the first selected item is the default to keep.
		mergeItems = chosen;
		mergeOpen = true;
	}

	/* move to another space: transfer ops, only into writable repos of writable spaces */
	let moveOpen = $state(false);
	let otherSpaces = $state<Space[]>([]);
	let moveSid = $state('');
	let moveRepo = $state('');
	let target = $state<SpaceDetail | undefined>(undefined);
	let loadingTarget = $state(false);
	/* status and work type mapping, as in the single-item move (item/moveSpace.ts) */
	let moveTypes = $state<{ name: string; level?: number }[]>([]);
	let mapping = $state<MoveMapping>({ status: {}, type: {} });
	const statusName = (id: string) => space.statuses.find((s) => s.id === id)?.name ?? 'No status';
	const targetRepos = $derived(writableRepos(target));
	async function openMove() {
		moveOpen = true;
		moveSid = moveRepo = '';
		target = undefined;
		try {
			const r = await qc.fetchQuery({ queryKey: qk.spaces, queryFn: () => api('GET /spaces'), staleTime: 0 });
			otherSpaces = r.spaces.filter((x) => x.id !== sid);
		} catch (e) {
			toastError(e, 'Could not load your spaces');
		}
	}
	async function pickSpace(id: string) {
		moveSid = id;
		moveRepo = '';
		target = undefined;
		mapping = { status: {}, type: {} };
		if (!id) return;
		loadingTarget = true;
		try {
			const [d, wt] = await Promise.all([
				qc.fetchQuery({ queryKey: qk.space(id), queryFn: () => api('GET /spaces/:sid', { params: { sid: id } }), staleTime: 60_000 }),
				qc.fetchQuery({ queryKey: qk.workTypes(id), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid: id } }), staleTime: 60_000 }).catch(() => ({ workTypes: [] }))
			]);
			if (moveSid !== id) return;
			target = d;
			moveTypes = wt.workTypes;
			moveRepo = writableRepos(d)[0]?.id ?? '';
			const levels = space.config.workTypes.levels as Record<string, number>;
			mapping = bulkMoveMapping(
				chosen,
				{ statuses: space.statuses, levelOf: (t) => levels[t] },
				{ statuses: d.statuses, first: d.config.boards[0]?.columns[0]?.statuses[0] ?? null, types: moveTypes }
			);
		} catch (e) {
			toastError(e, 'Could not open that space');
		} finally {
			loadingTarget = false;
		}
	}
	async function doMove() {
		const t = target;
		const repo = targetRepos.find((r) => r.id === moveRepo);
		if (!t || !repo) return;
		const what = chosen.length ? chosen : [...selected].map((id) => ({ key: id, title: '' }));
		const ok = await confirmDialog({
			title: `Move ${what.length} ${what.length === 1 ? 'item' : 'items'} to ${t.name}?`,
			message: moveSummary(what, t.name, repo.fullName, 8, chosen.length > 0),
			confirmLabel: 'Move items'
		});
		if (!ok) return;
		moveOpen = false;
		await runOps(mappedMoveOps([...selected], chosen, t.id, repo.id, mapping), `Moved to ${t.key}`);
		qc.invalidateQueries({ queryKey: qk.items(t.id) });
	}
</script>

{#if selected.size > 0}
	<div transition:rise class="z-sticky fixed bottom-4 left-1/2 flex max-w-[calc(100vw-32px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-md bg-inverse-bg px-3 py-2 text-inverse-text shadow-overlay" role="toolbar" aria-label="Bulk actions">
		<span class="text-sm font-semibold">{selected.size} selected</span>
		<label class="flex items-center gap-1 text-sm" title={NOTIFY_HINT}>
			<input type="checkbox" bind:checked={notify} aria-describedby="bulk-notify-hint" />Send notifications
		</label>
		<span id="bulk-notify-hint" class="sr-only">{NOTIFY_HINT}</span>
		{#if progress}
			<span class="flex items-center gap-2 text-sm" aria-live="polite">
				<span class="h-1.5 w-32 overflow-hidden rounded-pill bg-inverse-muted/40"><span class="meter block h-full bg-accent" style="width:{(progress.done / Math.max(1, progress.total)) * 100}%"></span></span>
				{progress.waiting ? `Slowing down, ${progress.waiting} s…` : `${progress.done} of ${progress.total}`}
			</span>
		{:else}
			<select class="select h-7 rounded-sm bg-raised pl-1.5 text-sm text-fg" aria-label="Move to sprint" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) moveTo(v); }}>
				<option value="">Move to…</option>
				{#each sprints as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
				<option value="backlog">Backlog</option>
			</select>
			<select class="select h-7 rounded-sm bg-raised pl-1.5 text-sm text-fg" aria-label="Set status" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'field', itemId: id, write: { field: 'status', value: v } }), 'Status'); }}>
				<option value="">Status…</option>
				{#each space.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
			<select class="select h-7 rounded-sm bg-raised pl-1.5 text-sm text-fg" aria-label="Change work type" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) each('type', v); }}>
				<option value="">Type…</option>
				{#each types as t (t)}<option value={t}>{t}</option>{/each}
			</select>
			<select class="select h-7 rounded-sm bg-raised pl-1.5 text-sm text-fg" aria-label="Set priority" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'field', itemId: id, write: { field: 'priority', value: v === '__clear' ? null : v } }), v === '__clear' ? 'Priority cleared' : 'Priority'); }}>
				<option value="">Priority…</option>
				<option value="__clear">No priority (clear)</option>
				{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>
			<select class="select h-7 rounded-sm bg-raised pl-1.5 text-sm text-fg" aria-label="Assign" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'assignees', itemId: id, add: [v], remove: [] }), 'Assign'); }}>
				<option value="">Assign…</option>
				{#each people as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
			</select>
			{#if items.length}
				<button class="rounded-sm px-1.5 py-1 text-sm hover:bg-inverse-muted/30" onclick={openEdit}>Edit labels or people…</button>
				{#if rank}
					<button class="rounded-sm p-1 hover:bg-inverse-muted/30" aria-label="Send to top" title="Send to top" onclick={() => sendTo('top')}><ArrowUpToLine size={16} /></button>
					<button class="rounded-sm p-1 hover:bg-inverse-muted/30" aria-label="Send to bottom" title="Send to bottom" onclick={() => sendTo('bottom')}><ArrowDownToLine size={16} /></button>
				{/if}
			{/if}
			<span class="relative">
				<button class="rounded-sm p-1 hover:bg-inverse-muted/30" aria-label="More bulk actions" aria-expanded={moreOpen} onclick={() => (moreOpen = !moreOpen)}><Ellipsis size={16} /></button>
				{#if moreOpen}
					<div role="menu" class="motion-pop absolute right-0 bottom-full mb-1 w-48 rounded-md border border-line bg-raised py-1 text-fg shadow-overlay">
						<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; each('watch'); }}>Watch</button>
						<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; dueValue = ''; dueClear = false; dueOpen = true; }}>Set due date…</button>
						<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; openParent(); }}>Set parent…</button>
						<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; openMove(); }}>Move to another space…</button>
						{#if canMerge && chosen.length >= 2 && chosen.length <= MAX_MERGE + 1}<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; openMerge(); }}>Merge…</button>{/if}
						<button role="menuitem" class="menu-item w-full" onclick={() => { moreOpen = false; confirmOpen = 'close'; }}>Close as not planned</button>
						{#if canDelete}<button role="menuitem" class="menu-item w-full text-danger-text" onclick={() => { moreOpen = false; confirmOpen = 'delete'; }}>Delete</button>{/if}
					</div>
				{/if}
			</span>
			<button class="rounded-sm p-1 text-inverse-muted hover:text-inverse-text" aria-label="Clear selection" onclick={() => selected.clear()}><X size={16} /></button>
		{/if}
	</div>
{/if}

<Modal open={confirmOpen !== null} title={confirmOpen === 'delete' ? `Delete ${selected.size} items?` : `Close ${selected.size} items as not planned?`} onclose={() => (confirmOpen = null)}>
	<p class="mb-4 text-sm">
		{confirmOpen === 'delete'
			? 'The issues are deleted on GitHub for good. This cannot be undone.'
			: 'The issues are closed with the reason "not planned". You can reopen them later.'}
	</p>
	<div class="flex justify-end gap-2">
		<button class="btn btn-subtle" onclick={() => (confirmOpen = null)}>Cancel</button>
		<button class="btn {confirmOpen === 'delete' ? 'btn-danger' : 'btn-primary'}" onclick={() => confirmOpen && each(confirmOpen)}>{confirmOpen === 'delete' ? 'Delete' : 'Close items'}</button>
	</div>
</Modal>

<Modal open={editOpen} title={step === 'edit' ? `Bulk edit ${chosen.length} items` : 'Review the changes'} onclose={() => (editOpen = false)}>
	{#if step === 'edit'}
		<div class="flex flex-col gap-3">
			<label class="flex flex-col gap-1 text-sm">
				Field
				<select class="input" bind:value={field}>
					<option value="labels">Labels</option>
					<option value="assignees">Assignees</option>
				</select>
			</label>
			<fieldset class="flex flex-col gap-1 text-sm">
				<legend class="mb-1">Change</legend>
				{#each MODES as [m, l] (m)}
					<label class="flex items-center gap-2"><input type="radio" name="bulk-mode" value={m} checked={mode === m} onchange={() => (mode = m)} />{l}</label>
				{/each}
			</fieldset>
			{#if mode !== 'clear'}
				<label class="flex flex-col gap-1 text-sm">
					{field === 'labels' ? 'Labels' : 'People (logins)'}, separated by commas
					<input class="input" list="bulk-values" bind:value={valuesText} placeholder={field === 'labels' ? 'ux, backend' : 'riya-k'} />
				</label>
				<datalist id="bulk-values">
					{#each field === 'labels' ? allLabels : people.map((p) => p.login) as v (v)}<option value={v}></option>{/each}
				</datalist>
			{/if}
			<div class="flex justify-end gap-2">
				<button class="btn btn-subtle" onclick={() => (editOpen = false)}>Cancel</button>
				<button class="btn btn-primary" disabled={mode !== 'clear' && !values.length} onclick={() => (step = 'review')}>Review</button>
			</div>
		</div>
	{:else}
		<div class="flex flex-col gap-3">
			{#if plan.length}
				<p class="text-sm">{plan.length} of {chosen.length} items change:</p>
				<ul class="max-h-72 overflow-auto rounded-sm border border-line text-sm" aria-label="Changes">
					{#each plan as c (c.item.id)}
						<li class="flex flex-col gap-0.5 border-b border-line px-2 py-1.5 last:border-b-0">
							<span><ItemKey itemKey={c.item.key} /> {c.item.title}</span>
							<span class="text-xs">
								{#if c.add.length}<span class="text-success-text">Adds {c.add.join(', ')}</span>{/if}
								{#if c.add.length && c.remove.length}; {/if}
								{#if c.remove.length}<span class="text-danger-text">Removes {c.remove.join(', ')}</span>{/if}
							</span>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted">Nothing would change. Go back and pick other values.</p>
			{/if}
			<div class="flex justify-end gap-2">
				<button class="btn btn-subtle" onclick={() => (step = 'edit')}>Back</button>
				<button class="btn btn-primary" disabled={!plan.length} onclick={applyEdit}>Apply changes</button>
			</div>
		</div>
	{/if}
</Modal>

<Modal open={dueOpen} title={`Due date for ${selected.size} ${selected.size === 1 ? 'item' : 'items'}`} onclose={() => (dueOpen = false)}>
	<form
		class="flex flex-col gap-3"
		onsubmit={(e) => {
			e.preventDefault();
			applyDue();
		}}
	>
		<label class="flex flex-col gap-1 text-sm">Due date<input class="input" type="date" bind:value={dueValue} disabled={dueClear} /></label>
		<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={dueClear} />Clear the due date</label>
		<div class="flex justify-end gap-2">
			<button type="button" class="btn btn-subtle" onclick={() => (dueOpen = false)}>Cancel</button>
			<button class="btn btn-primary" disabled={!dueClear && !dueValue}>{dueClear ? 'Clear due dates' : 'Set due date'}</button>
		</div>
	</form>
</Modal>

<Modal open={parentOpen} title={`Parent for ${selected.size} ${selected.size === 1 ? 'item' : 'items'}`} onclose={() => (parentOpen = false)}>
	<form
		class="flex flex-col gap-3"
		onsubmit={(e) => {
			e.preventDefault();
			parentOpen = false;
			each('parent', parentValue);
		}}
	>
		<div class="flex flex-col gap-1 text-sm">
			<label for="bulk-parent">Parent</label>
			<select id="bulk-parent" class="input" bind:value={parentValue}>
				<option value="">No parent (clear)</option>
				{#each parentChoices as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
			</select>
		</div>
		<div class="flex justify-end gap-2">
			<button type="button" class="btn btn-subtle" onclick={() => (parentOpen = false)}>Cancel</button>
			<button class="btn btn-primary">{parentValue ? 'Set parent' : 'Clear parent'}</button>
		</div>
	</form>
</Modal>

<Modal open={moveOpen} title={`Move ${selected.size} ${selected.size === 1 ? 'item' : 'items'} to another space`} onclose={() => (moveOpen = false)}>
	<div class="flex flex-col gap-3" data-testid="move-space">
		<label class="flex flex-col gap-1 text-sm">
			Space
			<select class="input" value={moveSid} onchange={(e) => pickSpace(e.currentTarget.value)}>
				<option value="">Pick a space</option>
				{#each otherSpaces as sp (sp.id)}<option value={sp.id}>{sp.name} ({sp.key})</option>{/each}
			</select>
		</label>
		{#if !otherSpaces.length}
			<p class="text-sm text-muted">You have no other spaces to move items to.</p>
		{:else if loadingTarget}
			<p class="text-sm text-muted" aria-live="polite">Checking that space…</p>
		{:else if target && !targetRepos.length}
			<p class="text-sm text-danger-text" role="alert">You cannot add items to {target.name}: you need write access to the space and one of its repositories.</p>
		{:else if target}
			<label class="flex flex-col gap-1 text-sm">
				Repository
				<select class="input" bind:value={moveRepo}>
					{#each targetRepos as r (r.id)}<option value={r.id}>{r.fullName}</option>{/each}
				</select>
			</label>
			{#if Object.keys(mapping.status).length}
				<fieldset class="flex flex-col gap-1.5 text-sm" data-testid="move-status-map">
					<legend class="mb-1 font-semibold">Status in {target.key}</legend>
					{#each Object.keys(mapping.status) as from (from)}
						<label class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
							<span class="truncate">From {statusName(from)}</span>
							<select class="input" bind:value={mapping.status[from]} aria-label={`Status in ${target.key} for items in ${statusName(from)}`}>
								{#each target.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
							</select>
						</label>
					{/each}
				</fieldset>
			{/if}
			{#if Object.keys(mapping.type).length}
				<fieldset class="flex flex-col gap-1.5 text-sm" data-testid="move-type-map">
					<legend class="mb-1 font-semibold">Work type in {target.key}</legend>
					{#each Object.keys(mapping.type) as from (from)}
						<label class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
							<span class="truncate">From {from}</span>
							<select class="input" bind:value={mapping.type[from]} aria-label={`Work type in ${target.key} for ${from} items`}>
								{#each moveTypes as t (t.name)}<option value={t.name}>{t.name}</option>{/each}
							</select>
						</label>
					{/each}
				</fieldset>
			{/if}
		{/if}
		{#if chosen.length}
			<p class="text-sm">These items move:</p>
			<ul class="max-h-48 overflow-auto rounded-sm border border-line text-sm" aria-label="Items to move">
				{#each chosen as it (it.id)}
					<li class="flex min-w-0 gap-2 border-b border-line px-2 py-1 last:border-b-0"><ItemKey itemKey={it.key} /><span class="truncate">{it.title}</span></li>
				{/each}
			</ul>
		{/if}
		<div class="flex justify-end gap-2">
			<button class="btn btn-subtle" onclick={() => (moveOpen = false)}>Cancel</button>
			<button class="btn btn-primary" disabled={!target || !moveRepo} onclick={doMove}>Move {selected.size} {selected.size === 1 ? 'item' : 'items'}</button>
		</div>
	</div>
</Modal>

<MergeDialog
	{sid}
	items={mergeItems}
	bind:open={mergeOpen}
	ondone={() => {
		selected.clear();
		ondone?.();
	}}
/>
