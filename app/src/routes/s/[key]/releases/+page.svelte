<!-- S20 releases: fix versions (GitHub milestones with the same title in each linked repo). -->
<script lang="ts">
	import type { Version } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { fmtDate } from '#lib/board.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { isOverdue, localToday, progressWidths, sortVersions, versionProgress } from '#lib/releases/progress.js';
	import Modal from '#lib/ui/Modal.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import { ChevronRight, Ellipsis, Package, Plus } from '@lucide/svelte';
	import { fold } from '#lib/ui/motion.js';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const versionsQ = createQuery(() => ({
		queryKey: qk.versions(ctx.sid ?? ''),
		queryFn: () => api('GET /spaces/:sid/versions', { params: { sid: ctx.sid! } }),
		enabled: !!ctx.sid
	}));
	const versions = $derived(sortVersions(versionsQ.data?.versions ?? []));
	const today = localToday();
	const items = $derived(ctx.items ?? []);
	const statuses = $derived(ctx.space?.statuses ?? []);
	const canEdit = $derived(ctx.canWrite);
	let expanded = $state<Record<string, boolean>>({});

	// Create and edit dialog
	let dlgOpen = $state(false);
	let editing = $state<Version | null>(null);
	let fTitle = $state('');
	let fDesc = $state('');
	let fDue = $state('');
	let busy = $state(false);
	function openCreate() {
		editing = null;
		fTitle = '';
		fDesc = '';
		fDue = '';
		dlgOpen = true;
	}
	function openEdit(v: Version) {
		editing = v;
		fTitle = v.title;
		fDesc = v.description ?? '';
		fDue = v.dueOn ?? '';
		dlgOpen = true;
	}
	const titleTaken = $derived(versions.some((v) => v.title.toLowerCase() === fTitle.trim().toLowerCase() && v.title !== editing?.title));

	async function refresh() {
		await qc.invalidateQueries({ queryKey: qk.versions(ctx.sid!) });
		await qc.invalidateQueries({ queryKey: qk.items(ctx.sid!) });
	}

	async function saveDialog(e?: SubmitEvent) {
		e?.preventDefault();
		const title = fTitle.trim();
		if (!ctx.sid || !title || titleTaken) return;
		busy = true;
		try {
			if (editing) {
				await api('PATCH /spaces/:sid/versions', {
					params: { sid: ctx.sid },
					body: { title: editing.title, ...(title !== editing.title ? { newTitle: title } : {}), description: fDesc.trim(), dueOn: fDue || null }
				});
				toast(`Saved ${title}`, 'success');
			} else {
				await api('POST /spaces/:sid/versions', { params: { sid: ctx.sid }, body: { title, description: fDesc.trim() || undefined, dueOn: fDue || null } });
				toast(`Created ${title}`, 'success');
			}
			dlgOpen = false;
			await refresh();
		} catch (err) {
			toastError(err, editing ? 'Could not save the version' : 'Could not create the version');
		} finally {
			busy = false;
		}
	}

	async function setState(v: Version, state: 'open' | 'closed') {
		try {
			await api('PATCH /spaces/:sid/versions', { params: { sid: ctx.sid! }, body: { title: v.title, state } });
			toast(state === 'closed' ? `${v.title} is released` : `${v.title} is back to unreleased`, 'success');
			await refresh();
		} catch (err) {
			toastError(err, state === 'closed' ? 'Could not release the version' : 'Could not reopen the version');
		}
	}

	// Release confirmation (warns when work is still open)
	let releasing = $state<Version | null>(null);
	const releasingOpen = $derived(releasing ? versionProgress(items, releasing.title, statuses) : null);

	// Delete confirmation
	let deleting = $state<Version | null>(null);
	async function confirmDelete() {
		const v = deleting;
		if (!v) return;
		busy = true;
		try {
			await api('DELETE /spaces/:sid/versions', { params: { sid: ctx.sid! }, body: { title: v.title } });
			toast(`Deleted ${v.title}`, 'success');
			deleting = null;
			await refresh();
		} catch (err) {
			toastError(err, 'Could not delete the version');
		} finally {
			busy = false;
		}
	}
	const statusOf = (id: string | null) => statuses.find((s) => s.id === id);
</script>

<svelte:head><title>Releases · {ctx.space?.name ?? ctx.key} · boardapp</title></svelte:head>

<main class="min-w-0 flex-1 overflow-auto p-6 max-sm:p-4">
<div class="mx-auto w-full max-w-5xl">
	<div class="mb-4 flex flex-wrap items-center gap-2">
		<h1 class="text-xl">Releases</h1>
		{#if canEdit}<button class="btn btn-primary ml-auto" onclick={openCreate}><Plus size={16} /> Create version</button>{/if}
	</div>

	{#if versionsQ.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-14"></div>{/each}</div>
	{:else if versionsQ.isError}
		<p class="mb-2">Could not load the versions. {versionsQ.error.message}</p>
		<button class="btn btn-secondary" onclick={() => versionsQ.refetch()}>Try again</button>
	{:else if versions.length === 0}
		<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line px-6 py-12 text-center">
			<Package size={32} class="text-muted" />
			<h2 class="text-md">No versions</h2>
			<p class="max-w-sm text-sm text-muted">Versions track what ships together. They are GitHub milestones.</p>
			{#if canEdit}<button class="btn btn-primary mt-2" onclick={openCreate}>Create version</button>{/if}
		</div>
	{:else}
		<div class="relative overflow-x-auto rounded-md border border-line">
			<table class="w-full min-w-[640px] text-sm">
				<thead class="bg-sunken text-left text-xs text-muted">
					<tr>
						<th class="px-3 py-2 font-semibold">Version</th>
						<th class="px-3 py-2 font-semibold">Status</th>
						<th class="w-48 px-3 py-2 font-semibold">Progress</th>
						<th class="px-3 py-2 font-semibold">Due</th>
						<th class="px-3 py-2 font-semibold">Description</th>
						<th class="w-10 px-3 py-2"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each versions as v (v.title)}
						{@const p = versionProgress(items, v.title, statuses)}
						{@const w = progressWidths(p)}
						{@const late = isOverdue(v, today)}
						{@const open = !!expanded[v.title]}
						<tr class="border-t border-line hover:bg-hover">
							<td class="px-3 py-2">
								<button
									class="flex items-center gap-1 font-semibold text-link hover:underline"
									aria-expanded={open}
									aria-controls={`v-${v.title}`}
									onclick={() => (expanded[v.title] = !open)}
								>
									<ChevronRight size={14} class="chev" />{v.title}
								</button>
							</td>
							<td class="px-3 py-2">
								<span class="rounded-xs px-1.5 py-0.5 text-xs font-semibold {v.state === 'closed' ? 'bg-status-done-bg text-status-done-text' : 'bg-status-todo-bg text-status-todo-text'}">
									{v.state === 'closed' ? 'Released' : 'Unreleased'}
								</span>
							</td>
							<td class="px-3 py-2">
								<div class="flex items-center gap-2">
									<div
										class="flex h-2 flex-1 overflow-hidden rounded-full bg-priority-track"
										role="img"
										aria-label={p.total ? `${p.done} done, ${p.inprogress} in progress, ${p.todo} to do` : 'No items'}
									>
										<span class="meter bg-success" style:width="{w.done}%"></span>
										<span class="meter bg-accent" style:width="{w.inprogress}%"></span>
									</div>
									<span class="w-14 shrink-0 text-right text-xs text-muted">{p.total} {p.total === 1 ? 'item' : 'items'}</span>
								</div>
							</td>
							<td class="px-3 py-2 whitespace-nowrap {late ? 'font-semibold text-danger-text' : ''}">
								{v.dueOn ? fmtDate(v.dueOn) : 'No date'}{#if late}<span class="sr-only"> (overdue)</span> <span aria-hidden="true">· late</span>{/if}
							</td>
							<td class="max-w-64 truncate px-3 py-2 text-muted">{v.description ?? ''}</td>
							<td class="px-3 py-2">
								{#if canEdit}
									<Menu label={`${v.title} actions`} align="right" triggerClass="icon-btn size-7" width="w-44">
										{#snippet trigger()}<Ellipsis size={16} />{/snippet}
										{#snippet children(close)}
											<button role="menuitem" class="menu-item" onclick={() => { close(); openEdit(v); }}>Edit</button>
											{#if v.state === 'open'}
												<button role="menuitem" class="menu-item" onclick={() => { close(); releasing = v; }}>Release</button>
											{:else}
												<button role="menuitem" class="menu-item" onclick={() => { close(); setState(v, 'open'); }}>Mark unreleased</button>
											{/if}
											<button role="menuitem" class="menu-item text-danger-text" onclick={() => { close(); deleting = v; }}>Delete</button>
										{/snippet}
									</Menu>
								{/if}
							</td>
						</tr>
						{#if open}
							<tr id={`v-${v.title}`} class="bg-sunken">
								<td colspan="6" class="p-0">
									<!-- A table row cannot fold its height, so its content does (motion.md row 9). -->
									<div class="px-3 py-2" transition:fold>
									{#if p.total === 0}
										<p class="py-2 text-sm text-muted">No work items have this version yet. Set it from an item's details.</p>
									{:else}
										<ul class="flex flex-col divide-y divide-line">
											{#each items.filter((i) => i.milestone === v.title) as it (it.id)}
												<li>
													<a href={`/s/${ctx.key}/backlog?item=${it.number}`} class="flex items-center gap-3 px-1 py-1.5 hover:bg-hover">
														<TypeIcon type={it.type} />
														<span class="w-20 shrink-0 font-mono text-xs text-muted {it.state === 'CLOSED' ? 'line-through' : ''}">{it.key}</span>
														<span class="min-w-0 flex-1 truncate">{it.title}</span>
														<StatusLozenge status={statusOf(it.statusId)} />
													</a>
												</li>
											{/each}
										</ul>
									{/if}
									</div>
								</td>

							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
</main>

<Modal bind:open={dlgOpen} title={editing ? `Edit ${editing.title}` : 'Create version'}>
	<form id="version-form" class="flex flex-col gap-3" onsubmit={saveDialog}>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Name
			<input class="input font-normal" bind:value={fTitle} required maxlength="120" placeholder="v1.2" aria-invalid={titleTaken} />
			{#if titleTaken}<span class="text-xs font-normal text-danger-text">A version with this name already exists.</span>{/if}
		</label>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Due date
			<input class="input font-normal" type="date" bind:value={fDue} />
		</label>
		<label class="flex flex-col gap-1 text-sm font-semibold">
			Description
			<textarea class="input min-h-20 py-2 font-normal" bind:value={fDesc} placeholder="What ships in this version (optional)"></textarea>
		</label>
		<p class="text-xs text-muted">Saved as a milestone with this name in every linked repository.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (dlgOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="version-form" disabled={busy || !fTitle.trim() || titleTaken}>{editing ? 'Save' : 'Create'}</button>
	{/snippet}
</Modal>

<Modal open={!!releasing} title={releasing ? `Release ${releasing.title}?` : 'Release'} onclose={() => (releasing = null)}>
	{#if releasingOpen && releasingOpen.total - releasingOpen.done > 0}
		<p class="mb-2">{releasingOpen.total - releasingOpen.done} of {releasingOpen.total} items are not done yet. They keep this version; move them by hand if they should ship later.</p>
	{:else}
		<p class="mb-2">Everything in this version is done.</p>
	{/if}
	<p class="text-sm text-muted">Releasing closes the milestone in every linked repository.</p>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (releasing = null)}>Cancel</button>
		<button class="btn btn-primary" onclick={() => { const v = releasing!; releasing = null; setState(v, 'closed'); }}>Release</button>
	{/snippet}
</Modal>

<Modal open={!!deleting} title={deleting ? `Delete ${deleting.title}?` : 'Delete version'} onclose={() => (deleting = null)}>
	<p class="mb-2">The milestone is removed from every linked repository. Items that had this version keep working but lose the version.</p>
	{#snippet footer()}
		<button class="btn btn-subtle" onclick={() => (deleting = null)}>Cancel</button>
		<button class="btn btn-danger" disabled={busy} onclick={confirmDelete}>Delete</button>
	{/snippet}
</Modal>
