<!-- S18 saved filters: your personal filters, with star, rename and delete. -->
<script lang="ts">
	import { ApiRequestError, type SavedFilter } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '$lib/api';
	import { qk } from '$lib/queries';
	import { isBoardFilter, savedFilterHref, savedFiltersKey, sortFilters } from '$lib/filters/saved';
	import { toast, toastError } from '$lib/toast.svelte';
	import Modal from '$lib/ui/Modal.svelte';
	import { Pencil, Search, Star, Trash2 } from '@lucide/svelte';

	const qc = useQueryClient();
	const filters = createQuery(() => ({ queryKey: savedFiltersKey, queryFn: () => api('GET /filters') }));
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	let find = $state('');
	const list = $derived(
		sortFilters(filters.data?.filters ?? []).filter((f) => !find.trim() || f.name.toLowerCase().includes(find.trim().toLowerCase()) || f.query.toLowerCase().includes(find.trim().toLowerCase()))
	);
	const spaceKey = (id: string | null) => spaces.data?.spaces.find((s) => s.id === id)?.key;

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

<main class="mx-auto w-full max-w-4xl overflow-auto p-6 max-sm:p-4">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Filters</h1>
		<a class="btn btn-secondary btn-sm ml-auto" href="/search?mode=query"><Search size={14} /> New query</a>
	</div>
	<p class="mb-4 text-sm text-muted">Searches and board filters you saved. Starred ones show in the sidebar of every space.</p>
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
		<div class="overflow-x-auto rounded-md border border-line">
			<table class="w-full min-w-[560px] text-sm">
				<thead class="bg-sunken text-left text-xs text-muted">
					<tr><th class="w-10 px-3 py-2"><span class="sr-only">Star</span></th><th class="px-3 py-2">Name</th><th class="px-3 py-2">Kind</th><th class="px-3 py-2">Query</th><th class="w-24 px-3 py-2"><span class="sr-only">Actions</span></th></tr>
				</thead>
				<tbody class="divide-y divide-line">
					{#each list as f (f.id)}
						<tr class="hover:bg-hover">
							<td class="px-3 py-2">
								<button class="icon-btn" aria-label={f.starred ? `Unstar ${f.name}` : `Star ${f.name}`} aria-pressed={f.starred} onclick={() => toggleStar(f)}>
									<Star size={16} class={f.starred ? 'fill-current text-priority-medium' : 'text-muted'} />
								</button>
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
							</td>
							<td class="px-3 py-2 text-muted">{isBoardFilter(f) ? `Board${spaceKey(f.spaceId) ? ` · ${spaceKey(f.spaceId)}` : ''}` : 'Search'}</td>
							<td class="max-w-80 truncate px-3 py-2 font-mono text-xs text-muted" title={f.query}>{f.query}</td>
							<td class="px-3 py-2">
								<div class="flex justify-end gap-1">
									<button class="icon-btn" aria-label={`Rename ${f.name}`} onclick={() => startRename(f)}><Pencil size={15} /></button>
									<button class="icon-btn" aria-label={`Delete ${f.name}`} onclick={() => { deleting = f; confirmOpen = true; }}><Trash2 size={15} /></button>
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</main>

<Modal bind:open={confirmOpen} title="Delete filter?">
	<p>"{deleting?.name}" will be removed from your filters. This does not change any work items.</p>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (confirmOpen = false)}>Cancel</button>
		<button class="btn btn-danger" onclick={remove}>Delete</button>
	{/snippet}
</Modal>
