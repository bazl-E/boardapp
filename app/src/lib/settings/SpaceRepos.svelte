<!-- Space settings > Details: the GitHub repositories linked to the space. Admins add and remove them and pick the
     default one for new work items. Saves at once (PUT /spaces/:sid/repos), apart from the Details form. -->
<script lang="ts">
	import type { Repo, SpaceDetail } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { Lock, Plus } from '@lucide/svelte';

	let { space, admin }: { space: SpaceDetail; admin: boolean } = $props();
	const qc = useQueryClient();
	const sid = $derived(space.id);

	/** The Worker accepts at most this many (it reads 20 repositories per Project). */
	const MAX_REPOS = 20;
	const defaultId = $derived(space.config.defaultRepo || space.repos[0]?.id || '');
	/** The default repository first, then GitHub's order. */
	const linked = $derived([...space.repos].sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId)));
	const multi = $derived(linked.length > 1);

	let adding = $state(false);
	let filter = $state('');
	let busy = $state<string | null>(null);
	// A Project links only repositories of its own owner, so only those are offered.
	const candidates = createQuery(() => ({
		queryKey: ['repos', space.ownerLogin],
		queryFn: () => api('GET /repos', { query: { owner: space.ownerLogin } }),
		enabled: adding && admin
	}));
	const shown = $derived(
		(candidates.data?.repos ?? [])
			.filter((r) => r.owner.toLowerCase() === space.ownerLogin.toLowerCase())
			.filter((r) => !linked.some((l) => l.id === r.id))
			.filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()))
	);

	/** Key of item 12 in `repo`, as the board shows it once the change is saved. */
	const exampleKey = (repoName: string, many: boolean) => (many ? `${space.config.key}-${repoName}-12` : `${space.config.key}-12`);

	async function save(ids: string[], done: string) {
		await api('PUT /spaces/:sid/repos', { params: { sid }, body: { repoIds: ids } });
		await Promise.all([qc.invalidateQueries({ queryKey: qk.space(sid) }), qc.invalidateQueries({ queryKey: qk.items(sid) }), qc.invalidateQueries({ queryKey: qk.spaces })]);
		toast(done, 'success');
	}

	async function add(r: Repo) {
		if (linked.length >= MAX_REPOS) return toast(`A space links up to ${MAX_REPOS} repositories`, 'error');
		if (!multi) {
			const ok = await confirmDialog({
				title: `Link ${r.fullName}?`,
				message: `With two repositories, work item keys show the repository name, so ${exampleKey(linked[0]?.name ?? 'repo', false)} becomes ${exampleKey(linked[0]?.name ?? 'repo', true)}. Links and searches with the short key keep finding items in the default repository.`,
				confirmLabel: 'Link repository'
			});
			if (!ok) return;
		}
		busy = r.id;
		try {
			await save([...linked.map((x) => x.id), r.id], `${r.fullName} is linked to the space`);
			adding = false;
			filter = '';
		} catch (e) {
			toastError(e, 'Could not link the repository');
		} finally {
			busy = null;
		}
	}

	async function remove(r: Repo) {
		const ok = await confirmDialog({
			title: `Unlink ${r.fullName}?`,
			message:
				'New work items can no longer be created in it here. Its issues already on the board stay in the space and on GitHub; move them to another repository first if you want them to keep a key of this space.' +
				(r.id === defaultId ? ' It is the default repository, so the first remaining one becomes the default.' : ''),
			confirmLabel: 'Unlink repository',
			tone: 'danger'
		});
		if (!ok) return;
		busy = r.id;
		try {
			await save(
				linked.map((x) => x.id).filter((id) => id !== r.id),
				`${r.fullName} is no longer linked`
			);
		} catch (e) {
			toastError(e, 'Could not unlink the repository');
		} finally {
			busy = null;
		}
	}

	async function makeDefault(r: Repo) {
		busy = r.id;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch: { defaultRepo: r.id } } });
			await qc.invalidateQueries({ queryKey: qk.space(sid) });
			toast(`New work items go to ${r.fullName}`, 'success');
		} catch (e) {
			toastError(e, 'Could not change the default repository');
		} finally {
			busy = null;
		}
	}
</script>

<section class="mb-8 max-w-xl" aria-labelledby="sd-repos" data-testid="details-repos">
	<h2 id="sd-repos" class="mb-2 text-base font-semibold">Repositories</h2>
	<p class="mb-2 text-sm text-muted">
		The GitHub repositories this space creates work items in. Items can move between them (More actions, Move). Only repositories owned by
		{space.ownerLogin} can be linked.
	</p>
	<ul class="flex flex-col gap-1" aria-label="Linked repositories">
		{#each linked as r (r.id)}
			<li class="flex flex-wrap items-center gap-2 rounded-md border border-line bg-raised px-3 py-2">
				<span class="min-w-0 flex-1 truncate text-sm font-medium" title={r.fullName}>{r.fullName}</span>
				{#if r.private}<span class="flex items-center gap-1 text-xs text-muted"><Lock size={12} aria-hidden="true" />Private</span>{/if}
				{#if r.id === defaultId}
					<span class="rounded-xs bg-accent-subtle px-1.5 py-0.5 text-xs font-semibold text-link">Default</span>
				{:else if admin}
					<button class="btn btn-subtle btn-sm" disabled={!!busy} onclick={() => makeDefault(r)} aria-label={`Make ${r.fullName} the default repository`}>Make default</button>
				{/if}
				{#if admin && multi}
					<button class="btn btn-subtle btn-sm" disabled={!!busy} onclick={() => remove(r)} aria-label={`Unlink ${r.fullName}`}>{busy === r.id ? 'Saving…' : 'Unlink'}</button>
				{/if}
			</li>
		{/each}
	</ul>
	{#if multi}
		<p class="mt-1 text-xs text-muted">Keys show the repository name, for example {exampleKey(linked[0]?.name ?? 'repo', true)}. The short form ({space.config.key}-12) still finds items in the default repository.</p>
	{/if}

	{#if admin}
		{#if !adding}
			<button class="btn btn-secondary mt-2" disabled={linked.length >= MAX_REPOS} onclick={() => (adding = true)}><Plus size={14} aria-hidden="true" /> Link a repository</button>
		{:else}
			<div class="mt-2 rounded-md border border-line p-2">
				<div class="mb-2 flex items-center gap-2">
					<input class="input flex-1" placeholder="Filter repositories" aria-label="Filter repositories to link" bind:value={filter} />
					<button class="btn btn-subtle" onclick={() => ((adding = false), (filter = ''))}>Cancel</button>
				</div>
				{#if candidates.isPending}
					<p class="p-2 text-sm text-muted">Loading repositories…</p>
				{:else if candidates.isError}
					<p class="p-2 text-sm text-danger-text">Could not load repositories. <button class="underline" onclick={() => candidates.refetch()}>Try again</button></p>
				{:else if !shown.length}
					<p class="p-2 text-sm text-muted">{filter.trim() ? 'No repositories match.' : `Every repository of ${space.ownerLogin} you can open is already linked.`}</p>
				{:else}
					<ul class="max-h-64 overflow-auto" aria-label="Repositories you can link">
						{#each shown as r (r.id)}
							<li class="flex items-center gap-2 rounded-sm px-2 py-1 hover:bg-hover">
								<span class="min-w-0 flex-1 truncate text-sm" title={r.fullName}>{r.fullName}</span>
								{#if r.private}<span class="text-xs text-muted">Private</span>{/if}
								<button class="btn btn-primary btn-sm" disabled={!!busy} onclick={() => add(r)} aria-label={`Link ${r.fullName}`}>{busy === r.id ? 'Linking…' : 'Link'}</button>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}
	{:else}
		<p class="mt-2 flex items-center gap-2 text-sm text-muted"><Lock size={14} aria-hidden="true" /> Only space admins can change the repositories.</p>
	{/if}
</section>
