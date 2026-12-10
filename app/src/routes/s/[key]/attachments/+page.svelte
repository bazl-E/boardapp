<!-- Attachments tab (optional, added in Space settings > Details > Tabs): every attachment of the space's items. -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { formatBytes } from '#lib/attachments/upload.js';
	import { itemPath, spaceAttachmentRows, type KindFilter } from '#lib/attachments/spaceList.js';
	import { FileText, Film, Image, Paperclip } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const q = createQuery(() => ({
		queryKey: ['space-attachments', ctx.sid ?? ''],
		queryFn: () => api('GET /spaces/:sid/attachments', { params: { sid: ctx.sid! } }),
		enabled: !!ctx.sid
	}));
	let kind = $state<KindFilter>('all');
	let text = $state('');
	const rows = $derived(spaceAttachmentRows(q.data?.attachments ?? [], ctx.items ?? [], kind, text));
	const KINDS: [KindFilter, string][] = [
		['all', 'All'],
		['image', 'Images'],
		['video', 'Videos'],
		['file', 'Files']
	];
	const ICONS = { image: Image, video: Film, file: FileText };
</script>

<svelte:head><title>Attachments · {ctx.space?.name ?? ctx.key} · boardapp</title></svelte:head>

<main class="min-h-0 flex-1 overflow-auto p-6 max-sm:p-3">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Attachments</h1>
		<div class="flex gap-1" role="radiogroup" aria-label="Kind of file">
			{#each KINDS as [k, label] (k)}
				<button role="radio" aria-checked={kind === k} class="btn h-7 {kind === k ? 'btn-primary' : 'btn-subtle'}" onclick={() => (kind = k)}>{label}</button>
			{/each}
		</div>
		<input class="input ml-auto w-64 max-sm:w-full" type="search" placeholder="Search attachments" aria-label="Search attachments" bind:value={text} />
	</div>
	{#if q.isPending}
		<div class="skeleton h-24 w-full rounded-md"></div>
	{:else if q.isError}
		<p class="rounded-md border border-line p-4 text-sm" role="alert">Could not load the attachments. <button class="underline" onclick={() => q.refetch()}>Try again</button></p>
	{:else if !q.data.attachments.length}
		<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line p-8 text-center text-muted">
			<Paperclip size={28} aria-hidden="true" />
			<p>No item in this space has attachments yet. Files added to items show up here.</p>
		</div>
	{:else}
		{#if q.data.partial}<p class="mb-2 text-sm text-muted" role="status">GitHub returned only part of the file list, so some attachments may be missing.</p>{/if}
		<ul class="divide-y divide-line rounded-md border border-line" aria-label="Attachments">
			{#each rows as { a, item } (a.repo + a.number + a.id)}
				{@const I = ICONS[a.kind]}
				<li class="flex items-center gap-3 px-4 py-2">
					<I size={16} class="shrink-0 text-muted" aria-hidden="true" />
					<a class="min-w-0 flex-1 truncate text-link hover:underline" href={a.url} target="_blank" rel="noopener">{a.name}</a>
					<span class="text-xs text-muted max-sm:hidden">{formatBytes(a.size)}</span>
					{#if item}
						<a class="w-48 shrink-0 truncate text-sm hover:underline max-sm:w-24" href={itemPath(ctx.key, item.key)} title={item.title}><span class="font-mono text-xs text-muted">{item.key}</span> {item.title}</a>
					{:else}
						<span class="w-48 shrink-0 truncate text-sm text-muted max-sm:w-24">{a.repo}#{a.number}</span>
					{/if}
				</li>
			{:else}
				<li class="px-4 py-3 text-sm text-muted">No attachment matches.</li>
			{/each}
		</ul>
	{/if}
</main>
