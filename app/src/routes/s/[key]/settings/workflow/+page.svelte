<!-- Space settings: the workflow. Free (any move) or restricted (a from-to grid plus "from any status" targets),
     optionally a separate workflow per work type. A diagram shows the statuses and moves (zoom, pan, fit, move
     nodes; positions are saved with the workflow). Saved in the space config; the Worker enforces it. Admin only. -->
<script lang="ts">
	import type { SpaceConfig } from '@boardapp/shared';
	import type { WorkflowRules } from '@boardapp/shared/workflow';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import SettingsTabs from '#lib/settings/SettingsTabs.svelte';
	import { Lock } from '@lucide/svelte';
	import WorkflowRulesSection from '#lib/item/WorkflowRulesSection.svelte';
	import WorkflowDiagram from '#lib/settings/WorkflowDiagram.svelte';
	import type { Positions } from '#lib/settings/workflowDiagram.js';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);
	const statuses = $derived(space.statuses);
	const types = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }), enabled: !!sid }));

	const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
	const blank = (): WorkflowRules => ({ mode: 'free', transitions: [], global: [] });
	let base = $state<WorkflowRules>(blank());
	let byType = $state<Record<string, WorkflowRules>>({});
	let positions = $state<Positions>({});
	let scope = $state(''); // '' = space workflow, else a work type name
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: SpaceConfig['workflow'] | null = null;
	function load() {
		const wf = space.config.workflow;
		base = { mode: wf.mode, transitions: clone(wf.transitions), global: clone(wf.global) };
		byType = clone(wf.byType ?? {});
		positions = clone(wf.positions ?? {});
		dirty = false;
		loadedFrom = wf;
	}
	$effect(() => {
		if (space.config.workflow !== loadedFrom && !dirty) load();
	});

	const rules = $derived(scope ? byType[scope] : base);
	const touch = () => (dirty = true);
	function setMode(mode: 'free' | 'restricted') {
		if (!rules) return;
		rules.mode = mode;
		touch();
	}
	const has = (from: string, to: string) => !!rules?.transitions.some((t) => t.from === from && t.to === to);
	function toggle(from: string, to: string) {
		if (!rules) return;
		rules.transitions = has(from, to) ? rules.transitions.filter((t) => !(t.from === from && t.to === to)) : [...rules.transitions, { from, to }];
		touch();
	}
	function toggleGlobal(to: string) {
		if (!rules) return;
		rules.global = rules.global.includes(to) ? rules.global.filter((x) => x !== to) : [...rules.global, to];
		touch();
	}
	function allowAll() {
		if (!rules) return;
		rules.transitions = statuses.flatMap((a) => statuses.filter((b) => b.id !== a.id).map((b) => ({ from: a.id, to: b.id })));
		touch();
	}
	function clearAll() {
		if (!rules) return;
		rules.transitions = [];
		rules.global = [];
		touch();
	}
	/** A node moved in the diagram: kept for everyone when an admin saves, for this view only otherwise. */
	function moveNode(id: string, p: { x: number; y: number }) {
		positions = { ...positions, [id]: p };
		if (admin) touch();
	}
	function resetLayout() {
		positions = {};
		if (admin) touch();
	}
	function addTypeWorkflow(name: string) {
		byType = { ...byType, [name]: { ...clone(base) } };
		scope = name;
		touch();
	}
	function removeTypeWorkflow(name: string) {
		const next = { ...byType };
		delete next[name];
		byType = next;
		scope = '';
		touch();
	}

	async function save() {
		saving = true;
		try {
			const workflow: SpaceConfig['workflow'] = {
				...base,
				...(Object.keys(byType).length ? { byType } : {}),
				...(space.config.workflow.rules ? { rules: space.config.workflow.rules } : {}),
				...(Object.keys(positions).length ? { positions } : {})
			};
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { workflow } } });
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast('Workflow saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the workflow');
		} finally {
			saving = false;
		}
	}
	const typeNames = $derived((types.data?.workTypes ?? []).map((t) => t.name));
</script>

<svelte:head><title>Workflow · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pb-16 max-sm:px-4">
	<SettingsTabs spaceKey={ctx.key} />
	<div class="settings-head" class:pinned={dirty}>
		<h1>Workflow</h1>
		<p class="settings-desc">Which status changes are allowed, for every work type or one at a time.</p>
		{#if admin}
			<span class="settings-actions">
				{#if dirty}<span class="text-sm text-muted">Unsaved changes</span><button class="btn btn-subtle" onclick={load}>Discard</button>{/if}
				<button class="btn btn-primary" disabled={!dirty || saving} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
			</span>
		{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change the workflow.</p>
	{/if}
	<p class="mb-3 max-w-2xl text-sm text-muted">
		Free lets work items move between any statuses. Restricted only allows the moves ticked below; the app and the server both refuse other moves.
	</p>

	<div class="mb-4 flex flex-wrap items-center gap-2">
		<label class="text-sm" for="wf-scope">Applies to</label>
		<select id="wf-scope" class="input w-auto max-w-full" bind:value={scope}>
			<option value="">All work types (space workflow)</option>
			{#each Object.keys(byType) as n (n)}<option value={n}>{n}</option>{/each}
		</select>
		{#if admin}
			{#if scope}
				<button class="btn btn-subtle btn-sm" onclick={() => removeTypeWorkflow(scope)}>Use the space workflow for {scope}</button>
			{:else}
				{@const free = typeNames.filter((n) => !byType[n])}
				{#if free.length}
					<select class="input w-auto max-w-full" aria-label="Add a workflow for a work type" onchange={(e) => { const v = e.currentTarget.value; if (v) addTypeWorkflow(v); e.currentTarget.value = ''; }}>
						<option value="">Add a workflow for a work type…</option>
						{#each free as n (n)}<option value={n}>{n}</option>{/each}
					</select>
				{/if}
			{/if}
		{/if}
	</div>

	{#if rules}
		<fieldset class="mb-4 flex gap-4" disabled={!admin}>
			<legend class="sr-only">Workflow mode</legend>
			<label class="flex items-center gap-2 text-sm"><input type="radio" name="wf-mode" checked={rules.mode === 'free'} onchange={() => setMode('free')} /> Free: any move</label>
			<label class="flex items-center gap-2 text-sm"><input type="radio" name="wf-mode" checked={rules.mode === 'restricted'} onchange={() => setMode('restricted')} /> Restricted: only listed moves</label>
		</fieldset>

		<section class="mb-4" aria-labelledby="wf-diagram-h">
			<div class="mb-1 flex flex-wrap items-center gap-2">
				<h2 id="wf-diagram-h" class="text-sm font-semibold">Diagram</h2>
				<span class="text-xs text-muted">{rules.mode === 'free' ? 'Free: any status can move to any other.' : 'Arrows are the allowed moves; dashed arrows come from any status.'}</span>
				{#if Object.keys(positions).length}<button class="btn btn-subtle btn-sm ml-auto" onclick={resetLayout}>Arrange automatically</button>{/if}
			</div>
			<WorkflowDiagram {statuses} {rules} {positions} onmove={moveNode} />
		</section>

		{#if rules.mode === 'restricted'}
			{#if admin}
				<div class="mb-2 flex gap-2">
					<button class="btn btn-subtle btn-sm" onclick={allowAll}>Allow every move</button>
					<button class="btn btn-subtle btn-sm" onclick={clearAll}>Clear all</button>
				</div>
			{/if}
			<div class="overflow-x-auto">
				<table class="text-sm" aria-label="Allowed moves">
					<thead>
						<tr>
							<th class="px-2 py-1 text-left text-xs text-muted">From \ To</th>
							{#each statuses as to (to.id)}<th class="px-2 py-1 text-xs font-semibold" scope="col">{to.name}</th>{/each}
						</tr>
					</thead>
					<tbody>
						<tr class="border-b border-line">
							<th class="px-2 py-1 text-left font-normal italic" scope="row">Any status</th>
							{#each statuses as to (to.id)}
								<td class="px-2 py-1 text-center">
									<input type="checkbox" aria-label={`Any status to ${to.name}`} checked={rules.global.includes(to.id)} disabled={!admin} onchange={() => toggleGlobal(to.id)} />
								</td>
							{/each}
						</tr>
						{#each statuses as from (from.id)}
							<tr>
								<th class="px-2 py-1 text-left font-semibold" scope="row">{from.name}</th>
								{#each statuses as to (to.id)}
									<td class="px-2 py-1 text-center">
										{#if from.id === to.id}
											<span class="text-muted" aria-hidden="true">·</span>
										{:else}
											<input
												type="checkbox"
												aria-label={`${from.name} to ${to.name}`}
												checked={has(from.id, to.id) || rules.global.includes(to.id)}
												disabled={!admin || rules.global.includes(to.id)}
												onchange={() => toggle(from.id, to.id)}
											/>
										{/if}
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{/if}
	<WorkflowRulesSection {space} {admin} {typeNames} />
</div>
