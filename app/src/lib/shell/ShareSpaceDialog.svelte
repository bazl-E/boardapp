<!-- Share a space: copy its link and see who has access. Access comes from GitHub (repository and Project permissions),
     so changes happen on GitHub; the dialog links there. -->
<script lang="ts">
	import type { SpaceDetail } from '@boardapp/shared';
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { Copy, ExternalLink } from '@lucide/svelte';

	let { open = $bindable(false), space, spaceKey }: { open?: boolean; space: SpaceDetail; spaceKey: string } = $props();
	const members = createQuery(() => ({
		queryKey: qk.members(space.id),
		queryFn: () => api('GET /spaces/:sid/members', { params: { sid: space.id }, query: {} }),
		enabled: open,
		staleTime: 300_000
	}));
	let text = $state('');
	const people = $derived(
		(members.data?.users ?? []).filter((u) => !text.trim() || `${u.login} ${u.name ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()))
	);
	const link = $derived(typeof location === 'undefined' ? `/s/${spaceKey}` : `${location.origin}/s/${spaceKey}`);

	async function copy() {
		try {
			await navigator.clipboard.writeText(link);
			toast('Space link copied');
		} catch {
			toast(`Copy this link: ${link}`);
		}
	}
</script>

<Modal bind:open title={`Share ${space.name}`} width="max-w-lg">
	<div class="mb-4">
		<label class="field-label" for="share-link">Space link</label>
		<div class="flex gap-2">
			<input id="share-link" class="input min-w-0 flex-1" readonly value={link} onfocus={(e) => e.currentTarget.select()} />
			<button class="btn btn-secondary" onclick={copy}><Copy size={14} />Copy link</button>
		</div>
		<p class="mt-1 text-xs text-muted">People need access to the space's GitHub repositories to open it.</p>
	</div>

	<h3 class="mb-1 text-sm font-semibold">People with access</h3>
	<input class="input mb-2" type="search" placeholder="Find a person" aria-label="Find a person with access" bind:value={text} />
	{#if members.isPending}
		<div class="skeleton h-16 w-full rounded-md"></div>
	{:else if members.isError}
		<p class="text-sm text-danger-text" role="alert">Could not load who has access. <button class="underline" onclick={() => members.refetch()}>Try again</button></p>
	{:else}
		<ul class="max-h-64 divide-y divide-line overflow-auto rounded-md border border-line" aria-label="People with access">
			{#each people as u (u.login)}
				<li class="flex items-center gap-2 px-3 py-1.5">
					<Avatar user={u} size={24} />
					<span class="min-w-0 flex-1 truncate text-sm">{u.name || u.login} <span class="text-muted">@{u.login}</span></span>
					<span class="rounded-xs px-1.5 text-xs {u.assignable === false ? 'bg-sunken text-muted' : 'bg-accent-subtle text-link'}">{u.assignable === false ? 'Can view' : 'Can edit'}</span>
				</li>
			{:else}
				<li class="px-3 py-2 text-sm text-muted">No one matches.</li>
			{/each}
		</ul>
		<p class="mt-1 text-xs text-muted">"Can edit" is write access to a linked repository; "Can view" is read access.</p>
	{/if}

	<h3 class="mt-4 mb-1 text-sm font-semibold">Manage access on GitHub</h3>
	<ul class="flex flex-col gap-1 text-sm">
		{#each space.repos as r (r.id)}
			<li><a class="inline-flex items-center gap-1 text-link hover:underline" href={`https://github.com/${r.fullName}/settings/access`} target="_blank" rel="noopener">{r.fullName}<ExternalLink size={12} aria-hidden="true" /></a></li>
		{/each}
		{#if space.url}
			<li><a class="inline-flex items-center gap-1 text-link hover:underline" href={`${space.url}/settings/access`} target="_blank" rel="noopener">The space's GitHub Project<ExternalLink size={12} aria-hidden="true" /></a></li>
		{/if}
	</ul>
</Modal>
