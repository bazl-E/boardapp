<!-- S18 saved filters: built-in filters, your personal filters (star, rename, details, copy, share, delete), filters people
     shared with you (editors may change them, viewers run them) and filters shared in your spaces. -->
<script lang="ts">
	import { ApiRequestError, type SavedFilter, type SpaceDetail } from '@boardapp/shared';
	import { createQueries, createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { fetchSpace, qk } from '#lib/queries.js';
	import { addShared, copyName, removeShared, shareable, type SharedFilter } from '#lib/filters/shared.js';
	import { ui } from '#lib/ui.svelte.js';
	import { isBoardFilter, savedFilterHref, savedFiltersKey, sortFilters } from '#lib/filters/saved.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import FilterSubscribeButton from '#lib/notifications/FilterSubscribeButton.svelte';
	import LoginList from '#lib/filters/LoginList.svelte';
	import { defaultFilterHref, defaultFilters } from '#lib/filters/defaults.js';
	import { recentViews } from '#lib/foryou/recent.js';
	import { Columns3, Copy, FileText, Pencil, Search, Share2, Star, Trash2 } from '@lucide/svelte';
	import { goto } from '$app/navigation';

	const qc = useQueryClient();
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters') }));
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	let find = $state('');
	const list = $derived(
		sortFilters(filters.data?.filters ?? []).filter((f) => !find.trim() || f.name.toLowerCase().includes(find.trim().toLowerCase()) || f.query.toLowerCase().includes(find.trim().toLowerCase()))
	);
	const spaceKey = (id: string | null) => spaces.data?.spaces.find((s) => s.id === id)?.key;
	const builtIn = defaultFilters(recentViews().map((r) => r.key));
	const own = (f: SavedFilter) => !f.access || f.access === 'owner';
	const canChange = (f: SavedFilter) => own(f) || f.access === 'edit';

	/* details: name, description and (owner) who may run or change it */
	let detailsOf = $state<SavedFilter | null>(null);
	let detailsOpen = $state(false);
	let dName = $state('');
	let dDesc = $state('');
	let dViewers = $state<string[]>([]);
	let dEditors = $state<string[]>([]);
	let dError = $state('');
	let dBusy = $state(false);
	function startDetails(f: SavedFilter) {
		detailsOf = f;
		dName = f.name;
		dDesc = f.description ?? '';
		dViewers = [...(f.viewers ?? [])];
		dEditors = [...(f.editors ?? [])];
		dError = '';
		detailsOpen = true;
	}
	async function saveDetails(e: SubmitEvent) {
		e.preventDefault();
		const f = detailsOf;
		if (!f) return;
		if (!dName.trim()) return void (dError = 'Give the filter a name.');
		dBusy = true;
		try {
			const body = { id: f.id, name: dName.trim(), description: dDesc.trim() || null, ...(own(f) ? { viewers: dViewers, editors: dEditors } : {}) };
			const next = await api('PATCH /filters', { body });
			qc.setQueryData<{ filters: SavedFilter[] }>(savedFiltersKey, (d) => d && { filters: d.filters.map((x) => (x.id === f.id ? next : x)) });
			detailsOpen = false;
			toast('Filter details saved', 'success');
		} catch (err) {
			if (err instanceof ApiRequestError && err.status === 409) dError = 'You already have a filter with that name.';
			else toastError(err, 'Could not save the filter details');
		} finally {
			dBusy = false;
		}
	}
	const details = createQueries(() => ({
		queries: (spaces.data?.spaces ?? []).slice(0, 12).map((s) => ({ queryKey: qk.space(s.id), queryFn: () => fetchSpace(s.id), staleTime: 60_000 }))
	}));
	const loaded = $derived(details.map((d) => d.data).filter((d): d is SpaceDetail => !!d));
	const shared = $derived(loaded.flatMap((sp) => sp.config.sharedFilters.map((f) => ({ sp, f }))));

	/* copy a filter (inventory 78) */
	async function copyFilter(f: SavedFilter) {
		const name = copyName(f.name, (filters.data?.filters ?? []).map((x) => x.name));
		try {
			const made = await api('POST /filters', { body: { name, query: f.query, spaceId: f.spaceId, starred: false } });
			qc.setQueryData<{ filters: SavedFilter[] }>(savedFiltersKey, (d) => d && { filters: [...d.filters, made] });
			toast(`Copied as "${name}"`, 'success');
		} catch (e) {
			toastError(e, 'Could not copy the filter');
		}
	}
	async function copyShared(f: SharedFilter) {
		const name = copyName(f.name, (filters.data?.filters ?? []).map((x) => x.name));
		try {
			const made = await api('POST /filters', { body: { name, query: f.query, spaceId: null, starred: false } });
			qc.setQueryData<{ filters: SavedFilter[] }>(savedFiltersKey, (d) => d && { filters: [...d.filters, made] });
			toast(`Saved to your filters as "${name}"`, 'success');
		} catch (e) {
			toastError(e, 'Could not copy the filter');
		}
	}

	/* share with a space: stored in the space config, so everyone in the space sees it */
	let sharing = $state<SavedFilter | null>(null);
	let shareOpen = $state(false);
	let shareTo = $state('');
	async function writeShared(sp: SpaceDetail, next: SharedFilter[], done: string) {
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid: sp.id }, body: { rev: sp.config.rev, patch: { sharedFilters: next } } });
			await qc.invalidateQueries({ queryKey: qk.space(sp.id) });
			toast(done, 'success');
			return true;
		} catch (e) {
			if (e instanceof ApiRequestError && e.status === 403) toast(`Only admins of ${sp.name} can change its shared filters.`, 'error');
			else toastError(e, 'Could not change the shared filters');
			return false;
		}
	}
	async function share() {
		const f = sharing;
		const sp = loaded.find((x) => x.id === shareTo);
		if (!f || !sp) return;
		if (await writeShared(sp, addShared(sp.config.sharedFilters, f, ui.me?.user.login, `sf_${Date.now().toString(36)}`), `"${f.name}" is shared with ${sp.name}`)) shareOpen = false;
	}
	/* create a board from a query filter: the board settings page of a space opens with the filter as the board query */
	let boarding = $state<SavedFilter | null>(null);
	let boardOpen = $state(false);
	let boardTo = $state('');
	const adminSpaces = $derived(loaded.filter((sp) => sp.viewerPermission === 'admin'));
	// The spaces may finish loading after the dialog opened: fall back to the first one.
	const boardTarget = $derived(adminSpaces.some((sp) => sp.id === boardTo) ? boardTo : (adminSpaces[0]?.id ?? ''));
	function startBoard(f: SavedFilter) {
		boarding = f;
		boardTo = (adminSpaces.find((sp) => sp.id === f.spaceId) ?? adminSpaces[0])?.id ?? '';
		boardOpen = true;
	}
	function makeBoard() {
		const f = boarding;
		const sp = adminSpaces.find((x) => x.id === boardTarget);
		if (!f || !sp) return;
		boardOpen = false;
		void goto(`/s/${sp.key}/settings/board?fromFilter=${encodeURIComponent(f.id)}`);
	}
	const unshare = (sp: SpaceDetail, f: SharedFilter) => writeShared(sp, removeShared(sp.config.sharedFilters, f.id), `"${f.name}" is no longer shared`);

	function patchCache(id: string, patch: Partial<SavedFilter>) {
		qc.setQueryData<{ filters: SavedFilter[] }>(savedFiltersKey, (d) => d && { filters: d.filters.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
	}

	async function toggleStar(f: SavedFilter) {
		patchCache(f.id, { starred: !f.starred });
		try {
			await api('PATCH /filters', { body: { id: f.id, starred: !f.starred } });
		} catch (e) {
			patchCache(f.id, { starred: f.starred });
			toastError(e, 'Could not change the star');
		}
	}

	let editing = $state<string | null>(null);
	let editName = $state('');
	let editError = $state('');
	function startRename(f: SavedFilter) {
		editing = f.id;
		editName = f.name;
		editError = '';
	}
	async function rename(f: SavedFilter) {
		const name = editName.trim();
		if (!name || name === f.name) {
			editing = null;
			return;
		}
		try {
			await api('PATCH /filters', { body: { id: f.id, name } });
			patchCache(f.id, { name });
			editing = null;
		} catch (e) {
			if (e instanceof ApiRequestError && e.status === 409) editError = 'You already have a filter with that name.';
			else toastError(e, 'Could not rename the filter');
		}
	}

	let deleting = $state<SavedFilter | null>(null);
	let confirmOpen = $state(false);
	async function remove() {
		const f = deleting;
		if (!f) return;
		confirmOpen = false;
		try {
			await api('DELETE /filters', { body: { id: f.id } });
			qc.setQueryData<{ filters: SavedFilter[] }>(savedFiltersKey, (d) => d && { filters: d.filters.filter((x) => x.id !== f.id) });
			toast(`Deleted "${f.name}"`);
		} catch (e) {
			toastError(e, 'Could not delete the filter');
		}
	}
</script>

<svelte:head><title>Filters · boardapp</title></svelte:head>

<main class="mx-auto w-full min-w-0 max-w-4xl overflow-auto p-6 max-sm:p-4">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Filters</h1>
		<a class="btn btn-secondary btn-sm ml-auto" href="/search?mode=query"><Search size={14} /> New query</a>
	</div>
	<p class="mb-4 text-sm text-muted">Searches and board filters you saved. Starred ones show in the sidebar of every space.</p>
	<section class="mb-6" aria-labelledby="default-h">
		<h2 id="default-h" class="mb-2 text-md">Default filters</h2>
		<ul class="flex flex-wrap gap-2" aria-label="Default filters">
			{#each builtIn as f (f.id)}
				<li><a class="btn btn-secondary btn-sm" href={defaultFilterHref(f)} title={f.query}>{f.name}</a></li>
			{/each}
		</ul>
	</section>
	<input class="input mb-4 max-w-xs" placeholder="Find a filter" aria-label="Find a filter" bind:value={find} />
	{#if filters.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-12"></div>{/each}</div>
	{:else if filters.isError}
		<p class="mb-2">Could not load your filters. {filters.error.message}</p>
		<button class="btn btn-secondary" onclick={() => filters.refetch()}>Try again</button>
	{:else if !filters.data.filters.length}
		<div class="rounded-md border border-dashed border-line p-8 text-center">
			<p class="mb-1 font-semibold">No saved filters yet</p>
			<p class="text-sm text-muted">Run a search or set filters on a board, then choose Save filter.</p>
		</div>
	{:else if !list.length}
		<p class="text-muted">No filter matches “{find}”.</p>
	{:else}
		<!-- relative: the sr-only header labels are absolutely positioned and would otherwise widen the page on phones. -->
		<div class="relative overflow-x-auto rounded-md border border-line">
			<table class="w-full min-w-[560px] text-sm">
				<thead class="bg-sunken text-left text-xs text-muted">
					<tr><th class="w-10 px-3 py-2"><span class="sr-only">Star</span></th><th class="px-3 py-2">Name</th><th class="px-3 py-2">Kind</th><th class="px-3 py-2">Query</th><th class="w-24 px-3 py-2"><span class="sr-only">Actions</span></th></tr>
				</thead>
				<tbody class="divide-y divide-line">
					{#each list as f (f.id)}
						<tr class="hover:bg-hover">
							<td class="px-3 py-2">
								{#if own(f)}
									<button class="icon-btn" aria-label={f.starred ? `Unstar ${f.name}` : `Star ${f.name}`} aria-pressed={f.starred} onclick={() => toggleStar(f)}>
										<Star size={16} class={f.starred ? 'fill-current text-priority-medium' : 'text-muted'} />
									</button>
								{/if}
							</td>
							<td class="px-3 py-2">
								{#if editing === f.id}
									<form onsubmit={(e) => { e.preventDefault(); rename(f); }}>
										<!-- svelte-ignore a11y_autofocus -->
										<input class="input h-8" aria-label="Filter name" bind:value={editName} autofocus onkeydown={(e) => e.key === 'Escape' && (editing = null)} onblur={() => rename(f)} />
										{#if editError}<span class="text-xs text-danger-text">{editError}</span>{/if}
									</form>
								{:else}
									<a class="font-semibold text-link hover:underline" href={savedFilterHref(f, spaces.data?.spaces ?? [])}>{f.name}</a>
								{/if}
								{#if f.description}<div class="max-w-80 truncate text-xs text-muted" title={f.description}>{f.description}</div>{/if}
								{#if !own(f)}
									<div class="text-xs text-muted">Shared by @{f.owner} · {f.access === 'edit' ? 'you can edit' : 'you can view'}</div>
								{:else if f.viewers?.length || f.editors?.length}
									<div class="text-xs text-muted">Shared with {(f.viewers?.length ?? 0) + (f.editors?.length ?? 0)} {(f.viewers?.length ?? 0) + (f.editors?.length ?? 0) === 1 ? 'person' : 'people'}</div>
								{/if}
							</td>
							<td class="px-3 py-2 text-muted">{isBoardFilter(f) ? `Board${spaceKey(f.spaceId) ? ` · ${spaceKey(f.spaceId)}` : ''}` : 'Search'}</td>
							<td class="max-w-80 truncate px-3 py-2 font-mono text-xs text-muted" title={f.query}>{f.query}</td>
							<td class="px-3 py-2">
								<div class="flex justify-end gap-1">
									{#if canChange(f)}
										<button class="icon-btn" aria-label={`Rename ${f.name}`} onclick={() => startRename(f)}><Pencil size={15} /></button>
										<button class="icon-btn" aria-label={`Details of ${f.name}`} title="Description and sharing" onclick={() => startDetails(f)}><FileText size={15} /></button>
									{/if}
									<button class="icon-btn" aria-label={`Copy ${f.name}`} onclick={() => copyFilter(f)}><Copy size={15} /></button>
									{#if own(f) && shareable(f.query)}<button class="icon-btn" aria-label={`Share ${f.name}`} onclick={() => { sharing = f; shareTo = loaded[0]?.id ?? ''; shareOpen = true; }}><Share2 size={15} /></button>{/if}
									{#if !isBoardFilter(f)}<button class="icon-btn" aria-label={`Create board from ${f.name}`} title="Create board from this filter" onclick={() => startBoard(f)}><Columns3 size={15} /></button>{/if}
									{#if own(f)}
										<FilterSubscribeButton filter={f} />
										<button class="icon-btn" aria-label={`Delete ${f.name}`} onclick={() => { deleting = f; confirmOpen = true; }}><Trash2 size={15} /></button>
									{/if}
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	<section class="mt-8" aria-labelledby="shared-h">
		<h2 id="shared-h" class="mb-1 text-md">Shared in your spaces</h2>
		<p class="mb-3 text-sm text-muted">Filters someone shared with a space. Everyone in that space sees them here.</p>
		{#if shared.length}
			<ul class="divide-y divide-line rounded-md border border-line">
				{#each shared as { sp, f } (sp.id + f.id)}
					<li class="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
						<a class="font-semibold text-link hover:underline" href={`/search?mode=query&q=${encodeURIComponent(f.query)}`}>{f.name}</a>
						<span class="text-muted">{sp.name}{f.owner ? ` · shared by ${f.owner}` : ''}</span>
						<span class="max-w-72 truncate font-mono text-xs text-muted" title={f.query}>{f.query}</span>
						<span class="ml-auto flex gap-1">
							<button class="icon-btn" aria-label={`Copy shared ${f.name}`} onclick={() => copyShared(f)}><Copy size={15} /></button>
							{#if sp.viewerPermission === 'admin' || f.owner === ui.me?.user.login}<button class="icon-btn" aria-label={`Stop sharing ${f.name}`} onclick={() => unshare(sp, f)}><Trash2 size={15} /></button>{/if}
						</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted">Nothing shared yet. Use the share button on one of your search filters.</p>
		{/if}
	</section>
</main>

<Modal bind:open={shareOpen} title="Share filter">
	<p class="mb-3">Share "{sharing?.name}" with everyone in a space. It is stored in the space settings.</p>
	<label class="flex flex-col gap-1 text-sm">Space
		<select class="input" bind:value={shareTo}>{#each loaded as sp (sp.id)}<option value={sp.id}>{sp.name}</option>{/each}</select>
	</label>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (shareOpen = false)}>Cancel</button>
		<button class="btn btn-primary" disabled={!shareTo} onclick={share}>Share</button>
	{/snippet}
</Modal>

<Modal bind:open={boardOpen} title="Create board from this filter">
	<p class="mb-3">The board of the space you pick will show only the items that match "{boarding?.name}". You can review the board settings before saving them.</p>
	{#if adminSpaces.length}
		<label class="flex flex-col gap-1 text-sm">Space
			<select class="input" value={boardTarget} onchange={(e) => (boardTo = e.currentTarget.value)} aria-label="Space for the board">{#each adminSpaces as sp (sp.id)}<option value={sp.id}>{sp.name}</option>{/each}</select>
		</label>
	{:else}
		<p class="text-sm text-muted">Only space admins can change a board, and you are not an admin of any space.</p>
	{/if}
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (boardOpen = false)}>Cancel</button>
		<button class="btn btn-primary" disabled={!boardTarget} onclick={makeBoard}>Open board settings</button>
	{/snippet}
</Modal>

<Modal bind:open={detailsOpen} title="Filter details">
	<form id="filter-details" class="flex flex-col gap-3" onsubmit={saveDetails}>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Name</span>
			<input class="input" bind:value={dName} maxlength="120" aria-invalid={!!dError} oninput={() => (dError = '')} />
			{#if dError}<span class="text-xs text-danger-text">{dError}</span>{/if}
		</label>
		<label class="flex flex-col gap-1 text-sm">
			<span class="font-semibold">Description</span>
			<textarea class="input h-auto min-h-16 py-1" bind:value={dDesc} maxlength="500" rows="3"></textarea>
		</label>
		{#if detailsOf && own(detailsOf)}
			<LoginList label="Viewers (can run it)" bind:value={dViewers} />
			<LoginList label="Editors (can also change it)" bind:value={dEditors} />
		{:else if detailsOf}
			<p class="text-xs text-muted">@{detailsOf.owner} owns this filter and decides who it is shared with.</p>
		{/if}
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (detailsOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="filter-details" disabled={dBusy}>{dBusy ? 'Saving…' : 'Save'}</button>
	{/snippet}
</Modal>

<Modal bind:open={confirmOpen} title="Delete filter?">
	<p>"{deleting?.name}" will be removed from your filters. This does not change any work items.</p>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (confirmOpen = false)}>Cancel</button>
		<button class="btn btn-danger" onclick={remove}>Delete</button>
	{/snippet}
</Modal>
