<!-- S21 components: areas of a space, stored as `component:<name>` labels plus lead and default assignee in the config. -->
<script lang="ts">
	import type { Component } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { componentCounts } from '#lib/releases/progress.js';
	import Modal from '#lib/ui/Modal.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { Ellipsis, Lock, Plus, Puzzle } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const admin = $derived(ctx.isAdmin);
	const compQ = createQuery(() => ({
		queryKey: qk.components(ctx.sid ?? ''),
		queryFn: () => api('GET /spaces/:sid/components', { params: { sid: ctx.sid! } }),
		enabled: !!ctx.sid
	}));
	const membersQ = createQuery(() => ({
		queryKey: qk.members(ctx.sid ?? ''),
		queryFn: () => api('GET /spaces/:sid/members', { params: { sid: ctx.sid! }, query: {} }),
		enabled: !!ctx.sid,
		staleTime: 300_000
	}));
	const members = $derived(membersQ.data?.users ?? []);
	const assignable = $derived(members.filter((m) => m.assignable !== false));
	const userOf = (login: string | null | undefined) => (login ? (members.find((m) => m.login === login) ?? { login }) : null);
	const components = $derived([...(compQ.data?.components ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
	const counts = $derived(componentCounts(ctx.items ?? []));

	let dlgOpen = $state(false);
	let editing = $state<Component | null>(null);
	let fName = $state('');
	let fDesc = $state('');
	let fLead = $state('');
	let fDefault = $state('');
	let busy = $state(false);
	const nameTaken = $derived(components.some((c) => c.name.toLowerCase() === fName.trim().toLowerCase() && c.name !== editing?.name));
	const nameBad = $derived(/[,]/.test(fName));

	function openCreate() {
		editing = null;
		fName = fDesc = fLead = fDefault = '';
		dlgOpen = true;
	}
	function openEdit(c: Component) {
		editing = c;
		fName = c.name;
		fDesc = c.description ?? '';
		fLead = c.lead ?? '';
		fDefault = c.defaultAssignee ?? '';
		dlgOpen = true;
	}
	async function refresh() {
		await qc.invalidateQueries({ queryKey: qk.components(ctx.sid!) });
		await qc.invalidateQueries({ queryKey: qk.space(ctx.sid!) });
		await qc.invalidateQueries({ queryKey: qk.items(ctx.sid!) });
		await qc.invalidateQueries({ queryKey: qk.labels(ctx.sid!) });
	}
	async function save(e?: SubmitEvent) {
		e?.preventDefault();
		const name = fName.trim();
		if (!ctx.sid || !name || nameTaken || nameBad) return;
		busy = true;
		const meta = { description: fDesc.trim() || null, lead: fLead || null, defaultAssignee: fDefault || null };
		try {
			if (editing) {
				await api('PATCH /spaces/:sid/components', { params: { sid: ctx.sid }, body: { name: editing.name, ...(name !== editing.name ? { newName: name } : {}), ...meta } });
				toast(`Saved ${name}`, 'success');
			} else {
				await api('POST /spaces/:sid/components', { params: { sid: ctx.sid }, body: { name, ...meta } });
				toast(`Created ${name}`, 'success');
			}
			dlgOpen = false;
			await refresh();
		} catch (err) {
			toastError(err, editing ? 'Could not save the component' : 'Could not create the component');
		} finally {
			busy = false;
		}
	}
	let deleting = $state<Component | null>(null);
	async function confirmDelete() {
		const c = deleting;
		if (!c) return;
		busy = true;
		try {
			await api('DELETE /spaces/:sid/components', { params: { sid: ctx.sid! }, body: { name: c.name } });
			toast(`Deleted ${c.name}`, 'success');
			deleting = null;
			await refresh();
		} catch (err) {
			toastError(err, 'Could not delete the component');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Components · {ctx.space?.name ?? ctx.key} · boardapp</title></svelte:head>

<main class="min-w-0 flex-1 overflow-auto p-6 max-sm:p-4">
<div class="mx-auto w-full max-w-5xl">
	<div class="mb-4 flex flex-wrap items-center gap-2">
		<h1 class="text-xl">Components</h1>
		{#if admin}<button class="btn btn-primary ml-auto" onclick={openCreate}><Plus size={16} /> Create component</button>{/if}
	</div>
	{#if !admin && ctx.space}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can add or change components.</p>
	{/if}

	{#if compQ.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-12"></div>{/each}</div>
	{:else if compQ.isError}
		<p class="mb-2">Could not load the components. {compQ.error.message}</p>
		<button class="btn btn-secondary" onclick={() => compQ.refetch()}>Try again</button>
	{:else if components.length === 0}
		<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line px-6 py-12 text-center">
			<Puzzle size={32} class="text-muted" />
			<h2 class="text-md">No components</h2>
			<p class="max-w-sm text-sm text-muted">Components split a space into areas, like API or Web.</p>
			{#if admin}<button class="btn btn-primary mt-2" onclick={openCreate}>Create component</button>{/if}
		</div>
	{:else}
		<div class="relative overflow-x-auto rounded-md border border-line">
			<table class="w-full min-w-[600px] text-sm">
				<thead class="bg-sunken text-left text-xs text-muted">
					<tr>
						<th class="px-3 py-2 font-semibold">Component</th>
						<th class="px-3 py-2 font-semibold">Description</th>
						<th class="px-3 py-2 font-semibold">Lead</th>
						<th class="px-3 py-2 font-semibold">Default assignee</th>
						<th class="px-3 py-2 text-right font-semibold">Items</th>
						<th class="w-10 px-3 py-2"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each components as c (c.name)}
						{@const n = counts.get(c.name.toLowerCase()) ?? 0}
						<tr class="border-t border-line hover:bg-hover">
							<td class="px-3 py-2 font-semibold">{c.name}</td>
							<td class="max-w-72 truncate px-3 py-2 text-muted">{c.description ?? ''}</td>
							<td class="px-3 py-2">
								{#if c.lead}<span class="flex items-center gap-2"><Avatar user={userOf(c.lead)} size={22} />{userOf(c.lead)?.name ?? c.lead}</span>{:else}<span class="text-muted">None</span>{/if}
							</td>
							<td class="px-3 py-2">{c.defaultAssignee ? (userOf(c.defaultAssignee)?.name ?? c.defaultAssignee) : 'Nobody'}</td>
							<td class="px-3 py-2 text-right">
								{#if n}<a class="text-link hover:underline" href={`/s/${ctx.key}/list?comp=${encodeURIComponent(encodeURIComponent(c.name))}`}>{n}</a>{:else}0{/if}
							</td>
							<td class="px-3 py-2">
								{#if admin}
									<Menu label={`${c.name} actions`} align="right" triggerClass="icon-btn size-7" width="w-40">
										{#snippet trigger()}<Ellipsis size={16} />{/snippet}
										{#snippet children(close)}
											<button role="menuitem" class="menu-item" onclick={() => { close(); openEdit(c); }}>Edit or rename</button>
											<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); deleting = c; }}>Delete</button>
										{/snippet}
									</Menu>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
</main>

<Modal bind:open={dlgOpen} title={editing ? `Edit ${editing.name}` : 'Create component'}>
	<form id="component-form" class="flex flex-col gap-3" onsubmit={save}>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Name
			<input class="input font-normal" bind:value={fName} required maxlength="40" placeholder="API" aria-invalid={nameTaken || nameBad} />
			{#if nameTaken}<span class="text-xs font-normal text-danger-text">A component with this name already exists.</span>{/if}
			{#if nameBad}<span class="text-xs font-normal text-danger-text">Names cannot contain commas.</span>{/if}
			{#if editing && fName.trim() && fName.trim() !== editing.name}<span class="text-xs font-normal text-muted">Renaming updates the label on every item.</span>{/if}
		</label>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Description
			<textarea class="input min-h-16 py-2 font-normal" bind:value={fDesc} placeholder="What this area covers (optional)"></textarea>
		</label>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Lead
			<select class="input font-normal" bind:value={fLead}>
				<option value="">None</option>
				{#each members as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
			</select>
		</label>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Default assignee
			<select class="input font-normal" bind:value={fDefault}>
				<option value="">Nobody</option>
				{#each assignable as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
			</select>
			<span class="text-xs font-normal text-muted">New items in this component go to this person.</span>
		</label>
	</form>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (dlgOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="component-form" disabled={busy || !fName.trim() || nameTaken || nameBad}>{editing ? 'Save' : 'Create'}</button>
	{/snippet}
</Modal>

<Modal open={!!deleting} title={deleting ? `Delete ${deleting.name}?` : 'Delete component'} onclose={() => (deleting = null)}>
	<p class="mb-2">
		The <code class="rounded-xs bg-code-bg px-1 font-mono text-xs">component:{deleting?.name}</code> label is removed from every linked repository{#if deleting && counts.get(deleting.name.toLowerCase())}, and from {counts.get(deleting.name.toLowerCase())} items{/if}. The items themselves stay.
	</p>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (deleting = null)}>Cancel</button>
		<button class="btn btn-danger" disabled={busy} onclick={confirmDelete}>Delete</button>
	{/snippet}
</Modal>
