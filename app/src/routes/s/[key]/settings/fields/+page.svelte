<!-- Space settings: the GitHub Project's custom fields. Create (text, number, date, single select), rename, edit
     options, delete with a confirm. Values are shown and edited on the work item. Admin only. -->
<script lang="ts">
	import type { CustomField } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import SettingsTabs from '#lib/settings/SettingsTabs.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { Lock, Plus, Trash2, X } from '@lucide/svelte';
	import FieldLayoutSection from '#lib/item/FieldLayoutSection.svelte';
	import OrgWorkTypes from '#lib/settings/OrgWorkTypes.svelte';

	const TYPES = [
		{ id: 'TEXT', label: 'Text' },
		{ id: 'NUMBER', label: 'Number' },
		{ id: 'DATE', label: 'Date' },
		{ id: 'SINGLE_SELECT', label: 'Single select' }
	] as const;
	const typeLabel = (t: string) => TYPES.find((x) => x.id === t)?.label ?? (t === 'ITERATION' ? 'Iteration' : t);

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);
	const key = $derived(['custom-fields', sid]);
	const fieldsQ = createQuery(() => ({ queryKey: key, queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }) }));
	const fields = $derived(fieldsQ.data?.fields ?? []);
	const refresh = () => qc.invalidateQueries({ queryKey: key });

	/* create */
	let creating = $state(false);
	let newName = $state('');
	let newType = $state<(typeof TYPES)[number]['id']>('TEXT');
	let newOptions = $state<string[]>(['']);
	let busy = $state(false);
	function openCreate() {
		creating = true;
		newName = '';
		newType = 'TEXT';
		newOptions = [''];
	}
	async function create() {
		busy = true;
		try {
			const options = newType === 'SINGLE_SELECT' ? newOptions.map((o) => o.trim()).filter(Boolean).map((name) => ({ name })) : undefined;
			await api('POST /spaces/:sid/fields', { params: { sid }, body: { name: newName.trim(), dataType: newType, options } });
			creating = false;
			await refresh();
			toast(`Field ${newName.trim()} created`, 'success');
		} catch (e) {
			toastError(e, 'Could not create the field');
		} finally {
			busy = false;
		}
	}

	/* edit */
	let editing = $state<{ f: CustomField; name: string; options: { id?: string; name: string }[] } | null>(null);
	function openEdit(f: CustomField) {
		editing = { f, name: f.name, options: (f.options ?? []).map((o) => ({ id: o.id, name: o.name })) };
	}
	async function saveEdit() {
		if (!editing) return;
		busy = true;
		try {
			const body: { name?: string; options?: { id?: string; name: string }[] } = {};
			if (editing.name.trim() !== editing.f.name) body.name = editing.name.trim();
			if (editing.f.dataType === 'SINGLE_SELECT') body.options = editing.options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim() }));
			await api('PATCH /spaces/:sid/fields/:fid', { params: { sid, fid: editing.f.id }, body });
			editing = null;
			await refresh();
			toast('Field saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the field');
		} finally {
			busy = false;
		}
	}

	/* delete */
	let deleting = $state<CustomField | null>(null);
	async function remove() {
		if (!deleting) return;
		busy = true;
		const name = deleting.name;
		try {
			await api('DELETE /spaces/:sid/fields/:fid', { params: { sid, fid: deleting.id } });
			deleting = null;
			await refresh();
			toast(`Field ${name} deleted`, 'success');
		} catch (e) {
			toastError(e, 'Could not delete the field');
		} finally {
			busy = false;
		}
	}
	/* work types (custom `type:` label types with a level) */
	const STANDARD = ['epic', 'story', 'task', 'bug', 'subtask'];
	const LEVELS = [
		{ v: 1, label: 'Epic level (parent of standard items)' },
		{ v: 0, label: 'Standard' },
		{ v: -1, label: 'Subtask level' }
	];
	const typesQ = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }) }));
	const levels = $derived(space.config.workTypes.levels);
	const isCustom = (name: string) => !STANDARD.includes(name.toLowerCase()) && Object.keys(levels).some((k) => k.toLowerCase() === name.toLowerCase());
	let typeName = $state('');
	let typeLevel = $state(0);
	async function saveLevels(next: Record<string, number>, msg: string) {
		busy = true;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { workTypes: { ...space.config.workTypes, levels: next } } } });
			await Promise.all([qc.invalidateQueries({ queryKey: qk.space(sid) }), qc.invalidateQueries({ queryKey: qk.workTypes(sid) })]);
			toast(msg, 'success');
		} catch (e) {
			toastError(e, 'Could not save the work types');
		} finally {
			busy = false;
		}
	}
	async function addType() {
		const name = typeName.trim();
		if ((typesQ.data?.workTypes ?? []).some((t) => t.name.toLowerCase() === name.toLowerCase())) return toastError(new Error(`${name} already exists`), 'Could not add the work type');
		await saveLevels({ ...levels, [name]: typeLevel }, `Work type ${name} added`);
		typeName = '';
	}
	async function removeType(name: string) {
		const next = { ...levels };
		for (const k of Object.keys(next)) if (k.toLowerCase() === name.toLowerCase()) delete next[k];
		await saveLevels(next, `Work type ${name} removed`);
	}
	const createOk = $derived(!!newName.trim() && (newType !== 'SINGLE_SELECT' || newOptions.some((o) => o.trim())));
</script>

<svelte:head><title>Fields · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pb-16 max-sm:px-4">
	<SettingsTabs spaceKey={ctx.key} />
	<div class="settings-head">
		<h1>Fields</h1>
		<p class="settings-desc">Custom fields and work types for this space.</p>
		{#if admin}<span class="settings-actions"><button class="btn btn-primary" onclick={openCreate}><Plus size={16} /> Create field</button></span>{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change fields.</p>
	{/if}
	<p class="mb-3 max-w-2xl text-sm text-muted">Extra fields of the space's GitHub Project. Status, priority, sprint, story points and due date have their own screens. Fill in values on each work item.</p>

	{#if fieldsQ.isPending}
		<p class="text-sm text-muted">Loading fields…</p>
	{:else if !fields.length}
		<p class="text-sm text-muted">No custom fields yet.</p>
	{:else}
		<table class="w-full max-w-2xl text-sm" aria-label="Custom fields">
			<thead><tr class="border-b border-line text-left text-xs text-muted"><th class="py-1">Name</th><th>Type</th><th>Options</th><th><span class="sr-only">Actions</span></th></tr></thead>
			<tbody>
				{#each fields as f (f.id)}
					<tr class="border-b border-line">
						<td class="py-2 font-semibold">{f.name}</td>
						<td>{typeLabel(f.dataType)}</td>
						<td class="text-muted">{(f.options ?? []).map((o) => o.name).join(', ')}</td>
						<td class="text-right">
							{#if admin && f.dataType !== 'ITERATION'}
								<button class="btn btn-subtle btn-sm" onclick={() => openEdit(f)} aria-label={`Edit ${f.name}`}>Edit</button>
								<button class="icon-btn size-8" onclick={() => (deleting = f)} aria-label={`Delete ${f.name}`}><Trash2 size={14} /></button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	<section class="mt-8 max-w-2xl" aria-labelledby="wt-h">
		<h2 id="wt-h" class="mb-1 text-base font-semibold">Work types</h2>
		<p class="mb-2 text-sm text-muted">Types GitHub does not provide for this owner are kept as <code>type:</code> labels. Add your own with a level; they show in every type picker.</p>
		<ul class="mb-4 divide-y divide-line rounded-md border border-line" aria-label="Work types">
			{#each typesQ.data?.workTypes ?? [] as t (t.id)}
				<li class="flex min-h-10 items-center gap-3 px-3 py-1.5 text-sm">
					<span class="min-w-0 flex-1 truncate" title={t.name}>{t.name}</span>
					<span class="text-xs text-muted">{t.level > 0 ? 'Epic level' : t.level < 0 ? 'Subtask level' : 'Standard'} · {t.source === 'native' ? 'GitHub type' : 'label'}</span>
					{#if admin && isCustom(t.name)}<button class="btn btn-subtle btn-sm" disabled={busy} onclick={() => removeType(t.name)} aria-label={`Remove work type ${t.name}`}>Remove</button>{/if}
				</li>
			{/each}
		</ul>
		{#if admin}
			<div class="flex flex-wrap items-end gap-2">
				<label class="block"><span class="field-label">New work type</span><input class="input w-48" bind:value={typeName} maxlength="40" /></label>
				<label class="block">
					<span class="field-label">Level</span>
					<select class="input w-auto" bind:value={typeLevel}>{#each LEVELS as l (l.v)}<option value={l.v}>{l.label}</option>{/each}</select>
				</label>
				<button class="btn btn-secondary" disabled={!typeName.trim() || busy} onclick={addType}>Add work type</button>
			</div>
		{/if}
	</section>
	<OrgWorkTypes {sid} />
	<FieldLayoutSection {space} {admin} typeNames={(typesQ.data?.workTypes ?? []).map((t) => t.name)} />
</div>

{#if creating}
	<Modal open={true} title="Create field" width="max-w-md" onclose={() => (creating = false)}>
		<div class="flex flex-col gap-3">
			<label class="block"><span class="field-label">Name</span><input class="input" bind:value={newName} maxlength="100" /></label>
			<label class="block">
				<span class="field-label">Type</span>
				<select class="input" bind:value={newType}>{#each TYPES as t (t.id)}<option value={t.id}>{t.label}</option>{/each}</select>
			</label>
			{#if newType === 'SINGLE_SELECT'}
				<fieldset>
					<legend class="field-label">Options</legend>
					{#each newOptions as _, i (i)}
						<div class="mb-1 flex gap-1">
							<input class="input h-8 flex-1" aria-label={`Option ${i + 1}`} bind:value={newOptions[i]} maxlength="100" />
							<button class="icon-btn size-8" aria-label={`Remove option ${i + 1}`} disabled={newOptions.length === 1} onclick={() => (newOptions = newOptions.filter((_, j) => j !== i))}><X size={14} /></button>
						</div>
					{/each}
					<button class="btn btn-subtle btn-sm" onclick={() => (newOptions = [...newOptions, ''])}><Plus size={14} /> Add option</button>
				</fieldset>
			{/if}
		</div>
		{#snippet footer()}
			<button class="btn btn-primary" disabled={!createOk || busy} onclick={create}>{busy ? 'Creating…' : 'Create'}</button>
			<button class="btn btn-subtle" onclick={() => (creating = false)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}

{#if editing}
	<Modal open={true} title={`Edit ${editing.f.name}`} width="max-w-md" onclose={() => (editing = null)}>
		<div class="flex flex-col gap-3">
			<label class="block"><span class="field-label">Name</span><input class="input" bind:value={editing.name} maxlength="100" /></label>
			{#if editing.f.dataType === 'SINGLE_SELECT'}
				<fieldset>
					<legend class="field-label">Options</legend>
					{#each editing.options as o, i (o.id ?? `new-${i}`)}
						<div class="mb-1 flex gap-1">
							<input class="input h-8 flex-1" aria-label={`Option ${i + 1}`} bind:value={o.name} maxlength="100" />
							<button class="icon-btn size-8" aria-label={`Remove option ${o.name || i + 1}`} disabled={editing?.options.length === 1} onclick={() => editing && (editing.options = editing.options.filter((_, j) => j !== i))}><X size={14} /></button>
						</div>
					{/each}
					<button class="btn btn-subtle btn-sm" onclick={() => editing && (editing.options = [...editing.options, { name: '' }])}><Plus size={14} /> Add option</button>
					<p class="mt-1 text-xs text-muted">Removing an option clears it on items that use it.</p>
				</fieldset>
			{/if}
		</div>
		{#snippet footer()}
			<button class="btn btn-primary" disabled={!editing?.name.trim() || busy} onclick={saveEdit}>{busy ? 'Saving…' : 'Save'}</button>
			<button class="btn btn-subtle" onclick={() => (editing = null)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}

{#if deleting}
	<Modal open={true} title={`Delete ${deleting.name}`} width="max-w-md" onclose={() => (deleting = null)}>
		<p class="text-sm">This deletes the field from the GitHub Project, with its value on every item. It cannot be undone.</p>
		{#snippet footer()}
			<button class="btn btn-danger" disabled={busy} onclick={remove}>Delete field</button>
			<button class="btn btn-subtle" onclick={() => (deleting = null)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}
