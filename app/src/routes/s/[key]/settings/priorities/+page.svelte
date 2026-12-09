<!-- Space settings: the priority list (a GitHub Project single-select field). Add, rename, recolour, reorder,
     delete with a move-to choice. Admin only. -->
<script lang="ts">
	import type { Item, Priority } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '$lib/api';
	import { qk } from '$lib/queries';
	import { getSpaceCtx } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import SettingsTabs from '$lib/settings/SettingsTabs.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import Modal from '$lib/ui/Modal.svelte';
	import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from '@lucide/svelte';

	const COLORS = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE'] as const;

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);

	type Row = { id?: string; name: string; color: string; description?: string };
	let rows = $state<Row[]>([]);
	let deletes = $state<{ id: string; name: string; moveTo: string }[]>([]);
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: Priority[] | null = null;
	function load() {
		rows = space.priorities.map((p) => ({ ...p }));
		deletes = [];
		dirty = false;
		loadedFrom = space.priorities;
	}
	$effect(() => {
		if (space.priorities !== loadedFrom && !dirty) load();
	});
	const touch = () => (dirty = true);
	function move(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= rows.length) return;
		const next = [...rows];
		[next[i], next[j]] = [next[j]!, next[i]!];
		rows = next;
		touch();
	}
	function add() {
		rows = [...rows, { name: '', color: 'GRAY' }];
		touch();
	}
	const items = $derived(ctx.items ?? []);

	/* "Set default": new items without a priority get this one (config.defaultPriority, saved at once). */
	const defaultId = $derived(space.config.defaultPriority ?? null);
	let settingDefault = $state(false);
	async function setDefault(id: string | null) {
		settingDefault = true;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { defaultPriority: id } } });
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(id ? `${rows.find((r) => r.id === id)?.name ?? 'Priority'} is the default` : 'No default priority', 'success');
		} catch (e) {
			toastError(e, 'Could not set the default priority');
		} finally {
			settingDefault = false;
		}
	}
	const usedBy = (id: string) => items.filter((x) => x.priorityId === id).length;

	/* delete with a move-to choice */
	let deleting = $state<{ index: number; row: Row } | null>(null);
	let moveTo = $state('');
	function askDelete(index: number) {
		const row = rows[index]!;
		if (!row.id) {
			rows = rows.filter((_, i) => i !== index);
			touch();
			return;
		}
		deleting = { index, row };
		moveTo = rows.find((r, i) => i !== index && r.id)?.id ?? '';
	}
	function confirmDelete() {
		if (!deleting) return;
		const { index, row } = deleting;
		deletes = [...deletes, { id: row.id!, name: row.name, moveTo }];
		rows = rows.filter((_, i) => i !== index);
		deleting = null;
		touch();
	}

	const problems = $derived.by(() => {
		const out: string[] = [];
		if (!rows.length) out.push('Keep at least one priority.');
		if (rows.some((r) => !r.name.trim())) out.push('Every priority needs a name.');
		const names = rows.map((r) => r.name.trim().toLowerCase());
		if (new Set(names).size !== names.length) out.push('Priority names must be different.');
		return out;
	});

	async function save() {
		if (problems.length) return;
		saving = true;
		try {
			// Items on a deleted priority move first, so nothing is left without one by surprise.
			for (const d of deletes) {
				if (!d.moveTo) continue;
				for (const it of items.filter((x) => x.priorityId === d.id)) {
					const r = await api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'priority', value: d.moveTo } });
					qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === r.id ? { ...x, priorityId: r.priorityId } : x)));
				}
			}
			const res = await api('PUT /spaces/:sid/priorities', {
				params: { sid },
				body: { options: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), color: r.color, ...(r.description ? { description: r.description } : {}) })), deletes: deletes.map((d) => d.id) }
			});
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			rows = res.priorities.map((p) => ({ ...p }));
			deletes = [];
			toast('Priorities saved', 'success');
		} catch (e) {
			toastError(e, 'Could not save the priorities');
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>Priorities · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pt-3 pb-16 max-sm:px-3">
	<nav class="text-sm text-muted" aria-label="Breadcrumb"><a href="/spaces" class="hover:underline">Spaces</a> / <a href={`/s/${ctx.key}/board`} class="hover:underline">{space.name}</a></nav>
	<SettingsTabs spaceKey={ctx.key} />
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Priorities</h1>
		{#if admin}
			<span class="ml-auto flex items-center gap-2">
				{#if dirty}<span class="text-sm text-muted">Unsaved changes</span><button class="btn btn-subtle" onclick={load}>Discard</button>{/if}
				<button class="btn btn-primary" disabled={!dirty || saving || problems.length > 0} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
			</span>
		{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change the priority list.</p>
	{/if}
	<p class="mb-3 max-w-2xl text-sm text-muted">The list is the Priority field of the space's GitHub Project, highest first. New work items without a priority get the default one, if you set it.</p>
	{#if problems.length && dirty}
		<ul class="mb-4 rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text" role="alert">{#each problems as p (p)}<li>{p}</li>{/each}</ul>
	{/if}

	<ol class="flex max-w-2xl flex-col gap-2" aria-label="Priority list">
		{#each rows as r, i (r.id ?? `new-${i}`)}
			<li class="flex items-center gap-2 rounded-md border border-line bg-raised p-2">
				<PriorityIcon priority={{ id: r.id ?? `new-${i}`, name: r.name || 'New', color: r.color }} all={rows.map((x, j) => ({ id: x.id ?? `new-${j}`, name: x.name, color: x.color }))} />
				<input class="input h-8 flex-1" aria-label={`Priority ${i + 1} name`} bind:value={r.name} disabled={!admin} oninput={touch} maxlength="60" />
				<select class="input h-8 w-32" aria-label={`Colour of ${r.name || 'new priority'}`} bind:value={r.color} disabled={!admin} onchange={touch}>
					{#each COLORS as c (c)}<option value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>{/each}
				</select>
				{#if r.id}<span class="w-20 text-right text-xs text-muted">{usedBy(r.id)} item{usedBy(r.id) === 1 ? '' : 's'}</span>{:else}<span class="w-20 text-right text-xs text-muted">new</span>{/if}
				{#if r.id && r.id === defaultId}
					<span class="rounded-xs bg-accent-subtle px-1.5 py-0.5 text-xs font-semibold text-link" data-testid="default-priority">Default</span>
					{#if admin}<button class="btn btn-subtle btn-sm" disabled={settingDefault} onclick={() => setDefault(null)} aria-label={`Clear ${r.name} as default`}>Clear default</button>{/if}
				{:else if admin && r.id}
					<button class="btn btn-subtle btn-sm" disabled={settingDefault} onclick={() => setDefault(r.id!)} aria-label={`Set ${r.name} as default`}>Set default</button>
				{/if}
				{#if admin}
					<button class="icon-btn size-8" aria-label={`Move ${r.name} up`} disabled={i === 0} onclick={() => move(i, -1)}><ArrowUp size={14} /></button>
					<button class="icon-btn size-8" aria-label={`Move ${r.name} down`} disabled={i === rows.length - 1} onclick={() => move(i, 1)}><ArrowDown size={14} /></button>
					<button class="icon-btn size-8" aria-label={`Delete ${r.name || 'new priority'}`} disabled={rows.length === 1} onclick={() => askDelete(i)}><Trash2 size={14} /></button>
				{/if}
			</li>
		{/each}
	</ol>
	{#if admin}<button class="btn btn-secondary btn-sm mt-3" onclick={add}><Plus size={14} /> Add priority</button>{/if}
	{#if deletes.length}
		<p class="mt-3 text-sm text-muted">On save: {#each deletes as d, i (d.id)}{i ? '; ' : ''}delete {d.name}{d.moveTo ? `, its items move to ${rows.find((r) => r.id === d.moveTo)?.name ?? 'another priority'}` : ', its items lose their priority'}{/each}.</p>
	{/if}
</div>

{#if deleting}
	<Modal open={true} title={`Delete ${deleting.row.name}`} width="max-w-md" onclose={() => (deleting = null)}>
		<p class="mb-3 text-sm">{usedBy(deleting.row.id!)} loaded work item{usedBy(deleting.row.id!) === 1 ? ' has' : 's have'} this priority. Where should they go?</p>
		<label class="block">
			<span class="field-label">Move its items to</span>
			<select class="input" bind:value={moveTo}>
				{#each rows.filter((r) => r.id && r.id !== deleting!.row.id) as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
				<option value="">No priority</option>
			</select>
		</label>
		{#snippet footer()}
			<button class="btn btn-danger" onclick={confirmDelete}>Delete</button>
			<button class="btn btn-subtle" onclick={() => (deleting = null)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}
