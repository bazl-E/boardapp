<!-- Error page for unknown addresses (404) and load errors: the status code, a short reason and the ways back. -->
<script lang="ts">
	import { page } from '$app/state';
	import { CircleAlert, LayoutGrid, Search, Sparkles } from '@lucide/svelte';

	const status = $derived(page.status);
	const notFound = $derived(status === 404);
	// Under /s/KEY/... offer that space too (the key is checked so a strange path never builds a strange link).
	const spaceKey = $derived.by(() => {
		const m = /^\/s\/([A-Za-z0-9][A-Za-z0-9_-]{0,19})(?:\/|$)/.exec(page.url.pathname);
		return m ? m[1]!.toUpperCase() : null;
	});
	const title = $derived(notFound ? 'This page does not exist' : status === 403 ? 'You cannot open this page' : 'Something went wrong');
	const reason = $derived(
		notFound
			? 'The address may be mistyped, or the page was moved or removed.'
			: status === 403
				? 'Your GitHub account does not have access to it.'
				: (page.error?.message ?? 'Try again in a moment.')
	);
</script>

<svelte:head><title>{status} {title} · boardapp</title></svelte:head>

<main class="mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center" data-testid="error-page">
	<CircleAlert size={40} class="text-muted" aria-hidden="true" />
	<p class="mt-4 font-mono text-xl font-semibold text-muted" aria-label={`Error ${status}`}>{status}</p>
	<h1 class="mt-1 text-xl">{title}</h1>
	<p class="mt-2 text-muted">{reason}</p>
	<p class="mt-1 text-sm break-all text-muted">{page.url.pathname}</p>
	<nav class="mt-6 flex flex-wrap justify-center gap-2" aria-label="Ways back">
		{#if spaceKey}
			<a class="btn btn-primary" href={`/s/${spaceKey}/board`}><LayoutGrid size={16} /> Open space {spaceKey}</a>
		{/if}
		<a class="btn {spaceKey ? 'btn-secondary' : 'btn-primary'}" href="/spaces"><LayoutGrid size={16} /> All spaces</a>
		<a class="btn btn-secondary" href="/for-you"><Sparkles size={16} /> For you</a>
		<a class="btn btn-secondary" href="/search"><Search size={16} /> Search work items</a>
	</nav>
</main>
