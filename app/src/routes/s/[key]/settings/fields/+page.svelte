<!-- Space settings: the GitHub Project's custom fields. Create (GitHub's text, number, date and single select, and
     our own kinds: paragraph, checkbox, URL, people, labels, formula, dependent dropdown, time stamp), rename, edit
     options and kind settings, delete with a confirm. Work types with their icons, and the field layout per type.
     Values are shown and edited on the work item. Admin only. -->
<script lang="ts">
	import type { CustomField, TypeIconId } from '@boardapp/shared';
	import { TYPE_ICON_IDS } from '@boardapp/shared';
	import { choicesFromText, FIELD_TYPE_CHOICES, fieldTypeLabel, isKind, parseTreeText, treeText, type FieldTypeChoice } from '#lib/settings/fieldKindsForm.js';
	import { iconFor, TYPE_ICON_LABELS } from '#lib/ui/typeIcons.svelte.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import SettingsTabs from '#lib/settings/SettingsTabs.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { Lock, Plus, Trash2, X } from '@lucide/svelte';
	import FieldLayoutSection from '#lib/item/FieldLayoutSection.svelte';
	import OrgWorkTypes from '#lib/settings/OrgWorkTypes.svelte';


	const FORMULA_EXAMPLE = '{Story points} * 2';
	const TREE_EXAMPLE = 'Web: Chrome, Safari\nMobile: iOS, Android';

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
	let newType = $state<FieldTypeChoice>('TEXT');
	let newOptions = $state<string[]>(['']);
	let newFormula = $state('');
	let newTree = $state('');
	let newChoices = $state('');
	const numberFields = $derived(fields.filter((f) => f.dataType === 'NUMBER' && f.kind !== 'formula').map((f) => f.name));
	let busy = $state(false);
	function openCreate() {
		creating = true;
		newName = '';
		newType = 'TEXT';
		newOptions = [''];
		newFormula = '';
		newTree = '';
		newChoices = '';
	}
	async function create() {
		busy = true;
		try {
			const options = newType === 'SINGLE_SELECT' ? newOptions.map((o) => o.trim()).filter(Boolean).map((name) => ({ name })) : undefined;
			const body = isKind(newType)
				? {
						name: newName.trim(),
						dataType: 'TEXT' as const,
						kind: newType,
						...(newType === 'formula' ? { formula: newFormula } : {}),
						...(newType === 'cascade' ? { tree: parseTreeText(newTree) } : {}),
						...(newType === 'labels' ? { choices: choicesFromText(newChoices) } : {})
					}
				: { name: newName.trim(), dataType: newType, options };
			await api('POST /spaces/:sid/fields', { params: { sid }, body });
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
	let editing = $state<{ f: CustomField; name: string; options: { id?: string; name: string }[]; formula: string; tree: string; choices: string } | null>(null);
	function openEdit(f: CustomField) {
		editing = { f, name: f.name, options: (f.options ?? []).map((o) => ({ id: o.id, name: o.name })), formula: f.formula ?? '', tree: treeText(f.tree), choices: (f.choices ?? []).join(', ') };
	}
	async function saveEdit() {
		if (!editing) return;
		busy = true;
		try {
			const body: { name?: string; options?: { id?: string; name: string }[]; deletes?: string[]; formula?: string; tree?: Record<string, string[]>; choices?: string[] } = {};
			if (editing.name.trim() !== editing.f.name) body.name = editing.name.trim();
			if (editing.f.dataType === 'SINGLE_SELECT') {
				body.options = editing.options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim() }));
				// Removed options lose their value on every item (GitHub clears it): name them and ask first.
				const kept = new Set(body.options.map((o) => o.id).filter(Boolean));
				const removed = (editing.f.options ?? []).filter((o) => !kept.has(o.id));
				if (removed.length) {
					const ok = await confirmDialog({
						title: `Remove ${removed.length === 1 ? `the option ${removed[0]!.name}` : `${removed.length} options`}?`,
						message: `Every item set to ${removed.map((o) => o.name).join(', ')} loses that value in ${editing.f.name}. This cannot be undone.`,
						confirmLabel: 'Remove and save',
						tone: 'danger'
					});
					if (!ok) return;
				}
				body.deletes = removed.map((o) => o.id);
			}
			if (editing.f.kind === 'formula' && editing.formula.trim() !== (editing.f.formula ?? '')) body.formula = editing.formula;
			if (editing.f.kind === 'cascade' && editing.tree !== treeText(editing.f.tree)) body.tree = parseTreeText(editing.tree);
			if (editing.f.kind === 'labels' && editing.choices !== (editing.f.choices ?? []).join(', ')) body.choices = choicesFromText(editing.choices);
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
	const createOk = $derived(
		!!newName.trim() &&
			(newType !== 'SINGLE_SELECT' || newOptions.some((o) => o.trim())) &&
			(newType !== 'formula' || !!newFormula.trim()) &&
			(newType !== 'cascade' || Object.keys(parseTreeText(newTree)).length > 0)
	);

	/* work type icons (config `typeIcons`) */
	const icons = $derived(space.config.typeIcons ?? {});
	async function setIcon(typeName: string, icon: TypeIconId | null) {
		const next = Object.fromEntries(Object.entries(icons).filter(([n]) => n.toLowerCase() !== typeName.toLowerCase()));
		if (icon) next[typeName] = icon;
		busy = true;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { typeIcons: next } } });
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(icon ? `${typeName} uses the ${TYPE_ICON_LABELS[icon].toLowerCase()} icon` : `${typeName} uses its default icon`, 'success');
		} catch (e) {
			toastError(e, 'Could not save the icon');
		} finally {
			busy = false;
		}
	}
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
						<td>{fieldTypeLabel(f)}</td>
						<td class="text-muted">
							{#if f.kind === 'formula'}<code>{f.formula}</code>
							{:else if f.kind === 'cascade'}{Object.keys(f.tree ?? {}).join(', ')}
							{:else if f.kind === 'labels'}{(f.choices ?? []).join(', ') || 'Any label'}
							{:else}{(f.options ?? []).map((o) => o.name).join(', ')}{/if}
						</td>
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
					{#if admin}
						<Menu label={`Icon for ${t.name}`} width="w-60" triggerClass="icon-btn size-8">
							{#snippet trigger()}<TypeIcon type={t.name} label={false} size={18} />{/snippet}
							{#snippet children(close)}
								<div class="grid grid-cols-4 gap-1 p-2" role="group" aria-label={`Icons for ${t.name}`}>
									{#each TYPE_ICON_IDS as ic (ic)}
										{@const on = iconFor(icons, t.name) === ic}
										<button role="menuitemradio" class="icon-btn size-11 {on ? 'bg-selected' : ''}" aria-checked={on} aria-label={TYPE_ICON_LABELS[ic]} title={TYPE_ICON_LABELS[ic]} disabled={busy} onclick={() => (close(), setIcon(t.name, ic))}>
											<TypeIcon type={t.name} icon={ic} label={false} size={20} />
										</button>
									{/each}
								</div>
								{#if Object.keys(icons).some((n) => n.toLowerCase() === t.name.toLowerCase())}
									<button role="menuitem" class="menu-item" onclick={() => (close(), setIcon(t.name, null))}>Use the default icon</button>
								{/if}
							{/snippet}
						</Menu>
					{:else}
						<TypeIcon type={t.name} label={false} size={18} />
					{/if}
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

{#snippet formulaInput(value: string, set: (v: string) => void, id: string)}
	<div>
		<label class="block" for={id}><span class="field-label">Formula</span></label>
		<input {id} class="input font-mono" {value} oninput={(e) => set(e.currentTarget.value)} maxlength="300" placeholder={FORMULA_EXAMPLE} aria-describedby={`${id}-help`} />
		<p id={`${id}-help`} class="mt-1 text-xs text-muted">Use + - * / and brackets, with number fields in braces. Number fields: {['Story points', ...numberFields].map((n) => `{${n}}`).join(', ')}.</p>
	</div>
{/snippet}

{#snippet treeInput(value: string, set: (v: string) => void, id: string)}
	<div>
		<label class="block" for={id}><span class="field-label">Options</span></label>
		<textarea {id} class="input min-h-24 py-1.5" {value} oninput={(e) => set(e.currentTarget.value)} placeholder={TREE_EXAMPLE} aria-describedby={`${id}-help`}></textarea>
		<p id={`${id}-help`} class="mt-1 text-xs text-muted">One option per line; the options that depend on it after a colon, separated by commas.</p>
	</div>
{/snippet}

{#snippet choicesInput(value: string, set: (v: string) => void, id: string)}
	<div>
		<label class="block" for={id}><span class="field-label">Allowed labels (optional)</span></label>
		<input {id} class="input" {value} oninput={(e) => set(e.currentTarget.value)} placeholder="frontend, backend" aria-describedby={`${id}-help`} />
		<p id={`${id}-help`} class="mt-1 text-xs text-muted">Separate with commas. Leave empty to allow any label.</p>
	</div>
{/snippet}

{#if creating}
	<Modal open={true} title="Create field" width="max-w-md" onclose={() => (creating = false)}>
		<div class="flex flex-col gap-3">
			<label class="block"><span class="field-label">Name</span><input class="input" bind:value={newName} maxlength="100" /></label>
			<label class="block">
				<span class="field-label">Type</span>
				<select class="input" bind:value={newType}>{#each FIELD_TYPE_CHOICES as t (t.id)}<option value={t.id}>{t.label}</option>{/each}</select>
				<span class="mt-1 block text-xs text-muted">{FIELD_TYPE_CHOICES.find((t) => t.id === newType)?.hint}</span>
			</label>
			{#if newType === 'formula'}
				{@render formulaInput(newFormula, (v) => (newFormula = v), 'new-formula')}
			{:else if newType === 'cascade'}
				{@render treeInput(newTree, (v) => (newTree = v), 'new-tree')}
			{:else if newType === 'labels'}
				{@render choicesInput(newChoices, (v) => (newChoices = v), 'new-choices')}
			{/if}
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
			{:else if editing.f.kind === 'formula'}
				{@render formulaInput(editing.formula, (v) => editing && (editing.formula = v), 'edit-formula')}
			{:else if editing.f.kind === 'cascade'}
				{@render treeInput(editing.tree, (v) => editing && (editing.tree = v), 'edit-tree')}
			{:else if editing.f.kind === 'labels'}
				{@render choicesInput(editing.choices, (v) => editing && (editing.choices = v), 'edit-choices')}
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
