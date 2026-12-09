<!-- Space settings: the GitHub Project's custom fields. Create (text, number, date, single select), rename, edit
     options, delete with a confirm. Values are shown and edited on the work item. Admin only. -->
<script lang="ts">
	import type { CustomField } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '$lib/api';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import SettingsTabs from '$lib/settings/SettingsTabs.svelte';
	import Modal from '$lib/ui/Modal.svelte';
	import { Lock, Plus, Trash2, X } from '@lucide/svelte';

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
	const createOk = $derived(!!newName.trim() && (newType !== 'SINGLE_SELECT' || newOptions.some((o) => o.trim())));
</script>

<svelte:head><title>Fields · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pt-3 pb-16 max-sm:px-3">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/board`} class="hover:underline">{space.name}</a></nav>
	<SettingsTabs spaceKey={ctx.key} />
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Fields</h1>
		{#if admin}<button class="btn btn-primary ml-auto" onclick={openCreate}><Plus size={14} /> Create field</button>{/if}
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
