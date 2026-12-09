<!-- /browse/[key] not-found state (found keys redirect in +page.ts). -->
<script lang="ts">
	import { SearchX } from '@lucide/svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const message = $derived(
		data.reason === 'bad_key'
			? `"${data.key}" is not a work item key. Keys look like APP-123.`
			: data.reason === 'no_space'
				? `No space you can open has the key ${data.key.split('-')[0]?.toUpperCase()}. It may have been renamed, or you may not have access to its repositories.`
				: `${data.key} does not exist, was deleted, or is in a repository you cannot open.`
	);
</script>

<svelte:head><title>{data.key} not found</title></svelte:head>

<main class="mx-auto flex max-w-lg flex-col items-center gap-3 px-4 py-24 text-center" data-testid="browse-not-found">
	<SearchX size={40} class="text-muted" aria-hidden="true" />
	<h1 class="text-xl font-semibold text-fg">Work item not found</h1>
	<p class="text-base text-muted">{message}</p>
	<div class="mt-2 flex gap-2">
		<a class="btn btn-primary" href="/spaces">Go to your spaces</a>
		<a class="btn" href="/search?q={encodeURIComponent(data.key)}">Search for it</a>
	</div>
</main>
