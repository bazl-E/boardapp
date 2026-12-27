<!-- Pages for customers of a ticket form (no account, no app around them). -->
<script lang="ts">
	let { children } = $props();
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

<main class="h-dvh overflow-auto bg-canvas px-4 py-10 max-sm:py-6">
	<div class="mx-auto w-full max-w-xl">{@render children()}</div>
</main>
