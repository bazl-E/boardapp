<!-- Dashboards view of the Reports tab: shared dashboards (space config, admins edit) and private ones (D1, each person's own).
     Edit mode adds, removes, reorders and resizes widgets and sets each widget's own filters. -->
<script lang="ts">
	import type { Dashboard, DashboardWidget, Item, SavedFilter, SpaceDetail } from '@boardapp/shared';
	import type { ItemHistory } from '@boardapp/shared/reports/history';
	import { moveWidget, newWidget, WIDGET_KINDS, widgetView, type WidgetKind } from '@boardapp/shared/reports/widgets';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api, ApiRequestError } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { savedFiltersKey } from '#lib/filters/saved.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import Menu from '#lib/ui/Menu.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import WidgetCard from './WidgetCard.svelte';
	import { filterOptions } from './state';
	import { dashboardZip, download, widgetFileName } from './export';
	import { toCsv } from '@boardapp/shared/reports/csv';
	import { Download, LayoutDashboard, Lock, Pencil, Plus, Printer, Trash2, Users } from '@lucide/svelte';

	interface Props {
		space: SpaceDetail;
		items: Item[];
		history: ItemHistory[];
		me: string | null;
		admin: boolean;
		now: number;
	}
	let { space, items, history, me, admin, now }: Props = $props();
	const qc = useQueryClient();
	const sid = $derived(space.id);

	const privateQ = createQuery(() => ({ queryKey: ['dashboards', space.id], queryFn: () => api('GET /spaces/:sid/dashboards', { params: { sid: space.id }, query: {} }) }));
	const filtersQ = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters'), staleTime: 60_000 }));
	const savedFilters = $derived<SavedFilter[]>((filtersQ.data?.filters ?? []).filter((f) => !f.spaceId || f.spaceId === space.id));

	type Entry = { d: Dashboard; scope: 'shared' | 'private' };
	const entries = $derived<Entry[]>([
		...(space.config.dashboards ?? []).map((d) => ({ d, scope: 'shared' as const })),
		...(privateQ.data?.dashboards ?? []).map((d) => ({ d, scope: 'private' as const }))
	]);
	const pickKey = (sid: string) => `boardapp.dashboard.${sid}`;
	let pickedId = $state<string | null>(null);
	$effect(() => {
		if (pickedId == null) {
			try {
				pickedId = localStorage.getItem(pickKey(space.id));
			} catch {
				/* storage blocked */
			}
		}
	});
	function pick(id: string) {
		if (editing) return;
		pickedId = id;
		try {
			localStorage.setItem(pickKey(space.id), id);
		} catch {
			/* storage blocked */
		}
	}
	const current = $derived(entries.find((e) => e.d.id === pickedId) ?? entries[0] ?? null);

	/* ---- editing ---- */
	let editing = $state(false);
	let draft = $state<Dashboard | null>(null);
	let saving = $state(false);
	const shown = $derived(editing && draft ? draft : (current?.d ?? null));
	const canEdit = $derived(!!current && (current.scope === 'private' || admin));
	let n = 0;
	const uid = (p: string) => `${p}${Date.now().toString(36)}${(++n).toString(36)}`;

	function startEdit() {
		if (!current) return;
		draft = structuredClone($state.snapshot(current.d)) as Dashboard;
		editing = true;
	}
	function cancelEdit() {
		editing = false;
		draft = null;
	}
	const setWidgets = (ws: DashboardWidget[]) => draft && (draft = { ...draft, widgets: ws });
	function addWidget(kind: WidgetKind) {
		if (!draft) return;
		if (draft.widgets.length >= 24) return toast('A dashboard holds up to 24 widgets', 'error');
		setWidgets([...draft.widgets, newWidget(kind, uid('w'))]);
	}

	async function persist(entry: { d: Dashboard; scope: 'shared' | 'private' }, remove = false) {
		if (entry.scope === 'private') {
			if (remove) await api('DELETE /spaces/:sid/dashboards/:did', { params: { sid, did: entry.d.id }, query: {}, body: {} });
			else await api('PUT /spaces/:sid/dashboards/:did', { params: { sid, did: entry.d.id }, query: {}, body: entry.d });
			await qc.invalidateQueries({ queryKey: ['dashboards', sid] });
			return;
		}
		const list = space.config.dashboards ?? [];
		const next = remove ? list.filter((x) => x.id !== entry.d.id) : list.some((x) => x.id === entry.d.id) ? list.map((x) => (x.id === entry.d.id ? entry.d : x)) : [...list, entry.d];
		await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { dashboards: next } } });
		await qc.invalidateQueries({ queryKey: qk.space(sid) });
	}
	function saveError(e: unknown) {
		if (e instanceof ApiRequestError && e.status === 409) toast('Someone else changed the space settings. Reload and try again.', 'error', { label: 'Reload', run: () => qc.invalidateQueries({ queryKey: qk.space(sid) }) });
		else toastError(e, 'Could not save the dashboard');
	}
	async function save() {
		if (!draft || !current) return;
		if (!draft.name.trim()) return toast('The dashboard needs a name', 'error');
		saving = true;
		try {
			await persist({ d: { ...draft, name: draft.name.trim() }, scope: current.scope });
			editing = false;
			draft = null;
			toast('Dashboard saved', 'success');
		} catch (e) {
			saveError(e);
		} finally {
			saving = false;
		}
	}
	async function remove() {
		if (!current) return;
		const ok = await confirmDialog({
			title: `Delete ${current.d.name}?`,
			message: current.scope === 'shared' ? 'This dashboard is shared: it goes for everyone in the space. The data it shows stays.' : 'Only your dashboard goes; the data it shows stays.',
			confirmLabel: 'Delete dashboard',
			tone: 'danger'
		});
		if (!ok) return;
		try {
			await persist(current, true);
			editing = false;
			draft = null;
			pickedId = null;
			toast('Dashboard deleted');
		} catch (e) {
			saveError(e);
		}
	}

	/* ---- create ---- */
	let createOpen = $state(false);
	let newName = $state('');
	let newScope = $state<'private' | 'shared'>('private');
	let template = $state<'blank' | 'team'>('team');
	async function create() {
		const name = newName.trim();
		if (!name) return;
		const widgets: DashboardWidget[] =
			template === 'team'
				? [
						{ ...newWidget('tile', uid('w')), tile: 'scope' },
						{ ...newWidget('tile', uid('w')), tile: 'completed' },
						{ ...newWidget('tile', uid('w')), tile: 'cycle' },
						newWidget('burndown', uid('w')),
						newWidget('status', uid('w')),
						newWidget('two-d', uid('w'))
					]
				: [];
		const d: Dashboard = { id: uid('d'), name, widgets };
		try {
			await persist({ d, scope: newScope });
			createOpen = false;
			newName = '';
			pick(d.id);
			if (!widgets.length) {
				draft = structuredClone(d);
				editing = true;
			}
			toast(`${name} created`, 'success');
		} catch (e) {
			saveError(e);
		}
	}

	/* ---- data ---- */
	const histMap = $derived(new Map(history.map((h) => [h.id, h])));
	const input = $derived({ items, history: histMap, space, me, now });
	const views = $derived((shown?.widgets ?? []).map((w) => widgetView(w, input)));
	const options = $derived(filterOptions(space, items));
	const SPAN: Record<number, string> = { 1: 'md:col-span-1', 2: 'md:col-span-2', 3: 'md:col-span-3' };

	function exportZip() {
		if (!shown) return;
		const z = dashboardZip(space.key, shown.name, views);
		download(z.name, z.bytes, 'application/zip');
	}
	function exportOne(i: number) {
		if (!shown) return;
		const v = views[i]!;
		download(widgetFileName(space.key, shown.name, i, v.title), toCsv([v.columns, ...v.rows]), 'text/csv;charset=utf-8');
	}
</script>

<div class="flex flex-col gap-4" data-testid="dashboards">
	<div class="no-print flex flex-wrap items-center gap-2">
		{#if entries.length}
			<label class="flex items-center gap-1.5 text-sm"><span class="text-muted">Dashboard</span>
				<select class="input h-8 w-auto max-w-64 py-0" value={current?.d.id} disabled={editing} onchange={(e) => pick(e.currentTarget.value)} data-testid="dashboard-select">
					{#if space.config.dashboards?.length}
						<optgroup label="Shared with the space">
							{#each entries.filter((e) => e.scope === 'shared') as e (e.d.id)}<option value={e.d.id}>{e.d.name}</option>{/each}
						</optgroup>
					{/if}
					{#if privateQ.data?.dashboards.length}
						<optgroup label="Only me">
							{#each entries.filter((e) => e.scope === 'private') as e (e.d.id)}<option value={e.d.id}>{e.d.name}</option>{/each}
						</optgroup>
					{/if}
				</select>
			</label>
			{#if current}
				<span class="flex items-center gap-1 text-xs text-muted" data-testid="dashboard-scope">
					{#if current.scope === 'shared'}<Users size={14} aria-hidden="true" /> Shared with everyone in {space.name}{:else}<Lock size={14} aria-hidden="true" /> Only you can see this{/if}
				</span>
			{/if}
		{/if}
		<div class="ml-auto flex flex-wrap items-center gap-2">
			{#if editing}
				<Menu label="Add widget" align="right" triggerClass="btn btn-secondary btn-sm" width="w-80">
					{#snippet trigger()}<Plus size={14} aria-hidden="true" /> Add widget{/snippet}
					{#snippet children(close)}
						{#each WIDGET_KINDS as k (k.kind)}
							<button type="button" role="menuitem" class="menu-item flex w-full flex-col items-start text-left" onclick={() => (close(), addWidget(k.kind))}>
								<span class="font-medium">{k.label}</span><span class="text-xs text-muted">{k.description}</span>
							</button>
						{/each}
					{/snippet}
				</Menu>
				<button type="button" class="btn btn-subtle btn-sm text-danger-text" onclick={remove}><Trash2 size={14} aria-hidden="true" /> Delete</button>
				<button type="button" class="btn btn-subtle btn-sm" onclick={cancelEdit}>Cancel</button>
				<button type="button" class="btn btn-primary btn-sm" disabled={saving} onclick={save}>{saving ? 'Saving…' : 'Save dashboard'}</button>
			{:else}
				{#if current && canEdit}<button type="button" class="btn btn-secondary btn-sm" onclick={startEdit}><Pencil size={14} aria-hidden="true" /> Edit</button>{/if}
				{#if shown?.widgets.length}
					<Menu label="Export dashboard" align="right" triggerClass="btn btn-secondary btn-sm" width="w-72">
						{#snippet trigger()}<Download size={14} aria-hidden="true" /> Export{/snippet}
						{#snippet children(close)}
							<button type="button" role="menuitem" class="menu-item w-full text-left" onclick={() => (close(), exportZip())}>All widgets (ZIP of CSV files)</button>
							{#each views as v, i (shown.widgets[i]!.id)}
								<button type="button" role="menuitem" class="menu-item w-full truncate text-left" onclick={() => (close(), exportOne(i))}>{v.title} (CSV)</button>
							{/each}
							<button type="button" role="menuitem" class="menu-item w-full text-left" onclick={() => (close(), window.print())}>Print or save as PDF</button>
						{/snippet}
					</Menu>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => window.print()}><Printer size={14} aria-hidden="true" /> Print</button>
				{/if}
				<button type="button" class="btn btn-primary btn-sm" onclick={() => { newScope = admin ? 'shared' : 'private'; createOpen = true; }}><Plus size={14} aria-hidden="true" /> New dashboard</button>
			{/if}
		</div>
	</div>

	{#if editing && draft}
		<label class="no-print block max-w-md text-sm"><span class="field-label">Dashboard name</span>
			<input class="input" bind:value={draft.name} maxlength="80" aria-label="Dashboard name" />
		</label>
	{/if}

	{#if !shown}
		<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line-strong p-8 text-center" data-testid="dashboards-empty">
			<LayoutDashboard size={28} class="text-muted" aria-hidden="true" />
			<p class="font-semibold">No dashboards yet</p>
			<p class="max-w-md text-sm text-muted">A dashboard puts the charts, numbers, saved filter results and tables you care about on one page, each with its own filters.</p>
		</div>
	{:else}
		<h2 class="hidden text-lg font-semibold print:block">{shown.name}</h2>
		{#if !shown.widgets.length}
			<p class="rounded-md border border-dashed border-line-strong p-6 text-center text-sm text-muted">This dashboard is empty. {editing ? 'Use Add widget to put a chart, a number or a table on it.' : canEdit ? 'Choose Edit to add widgets.' : ''}</p>
		{/if}
		<div class="grid grid-cols-1 gap-4 md:grid-cols-3" data-testid="dashboard-grid">
			{#each shown.widgets as w, i (w.id)}
				<div class="min-w-0 {SPAN[w.w] ?? 'md:col-span-1'}" data-testid="widget" data-kind={w.kind}>
					<WidgetCard
						widget={w}
						view={views[i]!}
						{space}
						index={i}
						count={shown.widgets.length}
						{editing}
						spaceKey={space.key}
						{options}
						{savedFilters}
						onchange={(nw) => draft && setWidgets(draft.widgets.map((x) => (x.id === nw.id ? nw : x)))}
						onmove={(by) => draft && setWidgets(moveWidget(draft.widgets, i, by))}
						onremove={() => draft && setWidgets(draft.widgets.filter((x) => x.id !== w.id))}
					/>
				</div>
			{/each}
		</div>
	{/if}
</div>

<Modal bind:open={createOpen} title="New dashboard">
	<form class="flex flex-col gap-3" onsubmit={(e) => (e.preventDefault(), create())} id="new-dashboard-form">
		<label class="block text-sm"><span class="field-label">Name</span>
			<input class="input" bind:value={newName} maxlength="80" placeholder="Team health" aria-label="New dashboard name" />
		</label>
		<fieldset class="flex flex-col gap-1 text-sm">
			<legend class="field-label">Who sees it</legend>
			<label class="flex items-center gap-2"><input type="radio" name="dscope" value="private" bind:group={newScope} /> Only me</label>
			<label class="flex items-center gap-2" title={admin ? undefined : 'Only space admins can share dashboards'}><input type="radio" name="dscope" value="shared" bind:group={newScope} disabled={!admin} /> Everyone in {space.name}{admin ? '' : ' (admins only)'}</label>
		</fieldset>
		<fieldset class="flex flex-col gap-1 text-sm">
			<legend class="field-label">Start with</legend>
			<label class="flex items-center gap-2"><input type="radio" name="dtemplate" value="team" bind:group={template} /> A few useful widgets (numbers, burndown, status, assignee by status)</label>
			<label class="flex items-center gap-2"><input type="radio" name="dtemplate" value="blank" bind:group={template} /> An empty dashboard</label>
		</fieldset>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (createOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="new-dashboard-form" disabled={!newName.trim()}>Create dashboard</button>
	{/snippet}
</Modal>
