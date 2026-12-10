<!-- Web links: a list kept in the issue body under a hidden marker (webLinks.ts), with add and remove. -->
<script lang="ts">
	import type { ItemDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { ExternalLink, Plus, X } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toastError } from '#lib/toast.svelte.js';
	import { parseWebLinks, validUrl, withWebLinks, type WebLink } from './webLinks';

	let { sid, item, canEdit }: { sid: string; item: ItemDetail; canEdit: boolean } = $props();
	const qc = useQueryClient();
	const links = $derived(parseWebLinks(item.body));
	let adding = $state(false);
	let url = $state('');
	let title = $state('');
	let busy = $state(false);
	const urlOk = $derived(validUrl(url.trim()));

	async function save(next: WebLink[]) {
		busy = true;
		const body = withWebLinks(item.body, next);
		try {
			await api('PATCH /items/:iid', { params: { iid: item.id }, body: { sid, body } });
			qc.setQueryData<ItemDetail>(qk.item(item.id), (old) => (old ? { ...old, body } : old));
			qc.invalidateQueries({ queryKey: qk.item(item.id) });
			return true;
		} catch (e) {
			toastError(e, 'Could not save the web links');
			return false;
		} finally {
			busy = false;
		}
	}
	async function add() {
		if (!urlOk || busy) return;
		if (await save([...links, { title: title.trim(), url: url.trim() }])) {
			url = '';
			title = '';
			adding = false;
		}
	}
</script>

{#if links.length || adding || canEdit}
	<section class="order-3" aria-label="Web links">
		<div class="mb-1 flex items-center gap-2">
			<h2 class="text-sm font-semibold">Web links</h2>
			{#if canEdit && !adding}<button class="icon-btn ml-auto size-6" aria-label="Add a web link" onclick={() => (adding = true)}><Plus size={14} /></button>{/if}
		</div>
		{#if links.length}
			<ul class="flex flex-col">
				{#each links as l, i (l.url + i)}
					<li class="group flex items-center gap-2 rounded-sm px-2 py-1 hover:bg-hover">
						<ExternalLink size={14} class="shrink-0 text-muted" />
						<a href={l.url} target="_blank" rel="noopener noreferrer" class="min-w-0 flex-1 truncate text-sm text-link hover:underline">{l.title || l.url}</a>
						{#if canEdit}<button class="icon-btn reveal size-6 opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label={`Remove web link ${l.title || l.url}`} disabled={busy} onclick={() => save(links.filter((_, j) => j !== i))}><X size={14} /></button>{/if}
					</li>
				{/each}
			</ul>
		{:else if !adding}
			<p class="px-2 text-sm text-muted">No web links yet.</p>
		{/if}
		{#if adding}
			<form class="mt-1 flex flex-col gap-1.5" onsubmit={(e) => (e.preventDefault(), add())}>
				<!-- svelte-ignore a11y_autofocus -->
				<input class="input h-7 text-sm" type="url" placeholder="https://" aria-label="Web link URL" bind:value={url} autofocus />
				<input class="input h-7 text-sm" placeholder="Link text (optional)" aria-label="Web link text" bind:value={title} maxlength="200" />
				<span class="flex gap-1.5">
					<button class="btn btn-primary h-7" type="submit" disabled={!urlOk || busy}>Add link</button>
					<button class="btn btn-subtle h-7" type="button" onclick={() => (adding = false)}>Cancel</button>
				</span>
			</form>
		{/if}
	</section>
{/if}
