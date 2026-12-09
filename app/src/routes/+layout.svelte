<script lang="ts">
	import '../app.css';
	import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
	import Root from '$lib/shell/Root.svelte';

	let { children } = $props();

	const queryClient = new QueryClient({
		defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } }
	});
</script>

<QueryClientProvider client={queryClient}>
	<Root>{@render children()}</Root>
</QueryClientProvider>
