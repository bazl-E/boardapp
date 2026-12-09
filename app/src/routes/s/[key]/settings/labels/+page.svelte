<!-- Space settings: labels (GitHub labels in every repository linked to the space). Create, rename, recolour, delete.
     Field labels (type:*, component:*, flagged) are managed by their own screens and hidden here. -->
<script lang="ts">
	import type { Label } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api, type RouteBody } from '$lib/api';
	import { qk } from '$lib/queries';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import SettingsTabs from '$lib/settings/SettingsTabs.svelte';
	import LabelChip from '$lib/ui/LabelChip.svelte';
	import { Lock, Plus, Trash2 } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const sid = $derived(space.id);
	// GitHub lets anyone with write access manage labels.
	const canManage = $derived(ctx.canWrite);
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }) }));
	const FIELD = /^(type:|component:|flagged$)/;
	const labels = $derived((labelsQ.data?.labels ?? []).filter((l) => !FIELD.test(l.name)).sort((a, b) => a.name.localeCompare(b.name)));
	const used = (name: string) => (ctx.items ?? []).filter((x) => x.labels.some((l) => l.name === name)).length;

	let busy = $state(false);
	async function run(ops: RouteBody<'PUT /spaces/:sid/labels'>['ops'], done: string) {
		busy = true;
		try {
			const r = await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops } });
			qc.setQueryData(qk.labels(sid), { labels: r.labels });
			qc.invalidateQueries({ queryKey: qk.items(sid) });
			toast(done, 'success', undefined, 2500);
			return true;
		} catch (e) {
			toastError(e, 'Could not change the labels');
			return false;
		} finally {
			busy = false;
		}
	}

	let newName = $state('');
	let newColor = $state('#0e8a16');
	async function create(e: SubmitEvent) {
		e.preventDefault();
		const name = newName.trim();
		if (!name) return;
		if (await run([{ op: 'create', name, color: newColor.replace('#', '') }], `Label ${name} created`)) newName = '';
	}

	let editing = $state<string | null>(null);
	let editName = $state('');
	let editColor = $state('');
	function startEdit(l: Label) {
		editing = l.name;
		editName = l.name;
		editColor = '#' + l.color;
	}
	async function saveEdit(l: Label) {
		const name = editName.trim();
		if (!name) return;
		const color = editColor.replace('#', '');
		if (name === l.name && color === l.color) return void (editing = null);
		if (await run([{ op: 'rename', name: l.name, newName: name, color }], name === l.name ? `Label ${name} updated` : `Label ${l.name} renamed to ${name}`)) editing = null;
	}
	async function remove(l: Label) {
		const n = used(l.name);
		if (!confirm(`Delete the label ${l.name} from every repository in this space?${n ? ` It is removed from ${n} loaded work item${n === 1 ? '' : 's'}.` : ''}`)) return;
		await run([{ op: 'delete', name: l.name }], `Label ${l.name} deleted`);
	}
</script>

<svelte:head><title>Labels · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pt-3 pb-16 max-sm:px-3">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/board`} class="hover:underline">{space.name}</a></nav>
	<SettingsTabs spaceKey={ctx.key} />
	<h1 class="mb-2 text-xl">Labels</h1>
	<p class="mb-3 max-w-2xl text-sm text-muted">Labels are GitHub labels. Changes here apply to every repository linked to this space.</p>
	{#if !canManage}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> You need write access to change labels.</p>
	{:else}
		<form class="mb-4 flex max-w-2xl flex-wrap items-end gap-2" onsubmit={create}>
			<label class="flex-1">
				<span class="field-label">New label</span>
				<input class="input" bind:value={newName} maxlength="50" placeholder="for example: needs-design" />
			</label>
			<label>
				<span class="field-label">Colour</span>
				<input class="input h-8 w-16 p-0.5" type="color" bind:value={newColor} aria-label="New label colour" />
			</label>
			<button class="btn btn-primary" disabled={busy || !newName.trim()}><Plus size={14} /> Create label</button>
		</form>
	{/if}

	{#if labelsQ.isPending}
		<div class="skeleton h-24 max-w-2xl"></div>
	{:else if labelsQ.isError}
		<p class="text-sm text-danger-text">Could not load the labels. <button class="underline" onclick={() => labelsQ.refetch()}>Try again</button></p>
	{:else}
		<ul class="flex max-w-2xl flex-col divide-y divide-line rounded-md border border-line" aria-label="Labels">
			{#each labels as l (l.name)}
				<li class="flex items-center gap-2 px-3 py-2">
					{#if editing === l.name}
						<input class="input h-8 flex-1" bind:value={editName} aria-label={`New name for ${l.name}`} maxlength="50" />
						<input class="input h-8 w-16 p-0.5" type="color" bind:value={editColor} aria-label={`Colour of ${l.name}`} />
						<button class="btn btn-primary btn-sm" disabled={busy} onclick={() => saveEdit(l)}>Save</button>
						<button class="btn btn-subtle btn-sm" onclick={() => (editing = null)}>Cancel</button>
					{:else}
						<LabelChip label={l} />
						<span class="flex-1 truncate text-sm text-muted">{l.description ?? ''}</span>
						<span class="text-xs text-muted">{used(l.name)} item{used(l.name) === 1 ? '' : 's'}</span>
						{#if canManage}
							<button class="btn btn-subtle btn-sm" aria-label={`Edit ${l.name}`} onclick={() => startEdit(l)}>Edit</button>
							<button class="icon-btn size-8" aria-label={`Delete ${l.name}`} disabled={busy} onclick={() => remove(l)}><Trash2 size={14} /></button>
						{/if}
					{/if}
				</li>
			{:else}
				<li class="px-3 py-2 text-sm text-muted">No labels yet.</li>
			{/each}
		</ul>
	{/if}
</div>
