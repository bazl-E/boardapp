<script lang="ts">
	import '../app.css';
	import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
	import { ApiRequestError } from '$lib/api';
	import { qk } from '$lib/queries';
	import Root from '$lib/shell/Root.svelte';

	let { children } = $props();

	// A 401 from any request means the session ended: re-check /me, and Root sends the person to sign in.
	const queryClient: QueryClient = new QueryClient({
		queryCache: new QueryCache({
			onError: (e, query) => {
				if (e instanceof ApiRequestError && e.status === 401 && query.queryKey[0] !== 'me') queryClient.invalidateQueries({ queryKey: qk.me });
			}
		}),
		defaultOptions: {
			queries: {
				staleTime: 30_000,
				refetchOnWindowFocus: true,
				retry: (n, e) => !(e instanceof ApiRequestError && e.status >= 400 && e.status < 500) && n < 2
			}
		}
	});
</script>

<QueryClientProvider client={queryClient}>
	<Root>{@render children()}</Root>
</QueryClientProvider>
