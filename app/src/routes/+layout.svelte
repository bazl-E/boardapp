<script lang="ts">
	import '../app.css';
	import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
	import { ApiRequestError } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { errorText, toast } from '#lib/toast.svelte.js';
	import Root from '#lib/shell/Root.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import TransitionDialog from '#lib/item/TransitionDialog.svelte';

	let { children } = $props();

	// A 401 from any request means the session ended: re-check /me, and Root sends the person to sign in.
	// A 429 (our API limit or GitHub's) shows one friendly toast, at most every 15 seconds, instead of silent error states.
	let lastSlowDown = 0;
	const queryClient: QueryClient = new QueryClient({
		queryCache: new QueryCache({
			onError: (e, query) => {
				if (e instanceof ApiRequestError && e.status === 401 && query.queryKey[0] !== 'me') queryClient.invalidateQueries({ queryKey: qk.me });
				if (e instanceof ApiRequestError && (e.status === 429 || e.code === 'rate_limited') && Date.now() - lastSlowDown > 15_000) {
					lastSlowDown = Date.now();
					toast(errorText(e), 'error');
				}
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
<ConfirmDialog />
<TransitionDialog />
