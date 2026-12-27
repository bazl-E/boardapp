<!-- S02: spaces list -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { ui } from '#lib/ui.svelte.js';
	import { FolderKanban, Plus } from '@lucide/svelte';

	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
</script>

<svelte:head><title>Spaces · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-3xl overflow-auto p-6 max-sm:p-4">
	<div class="mb-6 flex items-center justify-between gap-2">
		<h1 class="text-xl">Spaces</h1>
		<a class="btn btn-primary" href="/spaces/new"><Plus size={16} /> Create space</a>
	</div>
	{#if ui.me?.access.chosenRepos}
		<p class="mb-4 rounded-md border border-line p-3 text-sm text-muted">
			You signed in with chosen repositories. Something missing? <a class="text-link underline" href="/settings/account">Change which repositories boardapp can reach</a>. Spaces in a personal account
			are not available this way.
		</p>
	{/if}
	{#if spaces.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-14"></div>{/each}</div>
	{:else if spaces.isError}
		<div class="rounded-md border border-line p-6 text-center">
			<p class="mb-3">We could not load your spaces. {spaces.error.message}</p>
			<button class="btn btn-secondary" onclick={() => spaces.refetch()}>Try again</button>
		</div>
	{:else if spaces.data.spaces.length === 0}
		<div class="flex flex-col items-center rounded-md border border-dashed border-line-strong p-10 text-center">
			<FolderKanban size={40} class="mb-3 text-muted" />
			<h2 class="mb-1 text-md">No spaces yet</h2>
			<p class="mb-4 max-w-sm text-muted">A space is a board and backlog for one or more GitHub repositories.</p>
			<a class="btn btn-primary" href="/spaces/new"><Plus size={16} /> Create your first space</a>
		</div>
	{:else}
		<ul class="divide-y divide-line rounded-md border border-line">
			{#each spaces.data.spaces as s (s.id)}
				<li>
					<a href={`/s/${s.key}`} class="flex items-center gap-3 px-4 py-3 hover:bg-hover">
						<span class="flex size-9 items-center justify-center rounded-md bg-accent-subtle font-mono text-sm font-semibold text-link">{s.key.slice(0, 3)}</span>
						<span class="min-w-0 flex-1">
							<span class="block truncate font-semibold">{s.name}</span>
							<span class="block truncate text-sm text-muted">{s.key} · {s.ownerLogin} · Project #{s.projectNumber}</span>
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</main>
