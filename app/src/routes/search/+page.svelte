<!-- Search across spaces. The query lives in ?q=; ?mode=query switches to the query language with autocomplete. -->
<script lang="ts">
	import { ApiRequestError, formatQueryError, parseQuery, type SpaceDetail } from '@boardapp/shared';
	import { createQueries, createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '$lib/api';
	import { fetchSpace, qk } from '$lib/queries';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import { timeAgo } from '$lib/board';
	import QueryInput from '$lib/query/QueryInput.svelte';
	import { completionContext } from '$lib/query/context';
	import SaveFilterDialog from '$lib/filters/SaveFilterDialog.svelte';
	import { Bookmark, Search } from '@lucide/svelte';

	const q = $derived(page.url.searchParams.get('q') ?? '');
	const mode = $derived(page.url.searchParams.get('mode') === 'query' ? 'query' : 'basic');
	let draft = $state('');
	let saveOpen = $state(false);
	$effect(() => {
		draft = q;
	});

	// Autocomplete values come from the spaces you can open (details are usually cached already).
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces'), enabled: mode === 'query' }));
	const details = createQueries(() => ({
		queries: (spaces.data?.spaces ?? []).slice(0, 8).map((s) => ({ queryKey: qk.space(s.id), queryFn: () => fetchSpace(s.id), staleTime: 300_000 }))
	}));
	const loaded = $derived(details.map((d) => d.data).filter((d): d is SpaceDetail => !!d));
	const qctx = $derived(completionContext(loaded));

	/** Syntax check while typing (values are checked by the server against each space). */
	const localProblem = $derived.by(() => {
		if (mode !== 'query' || !draft.trim()) return null;
		const r = parseQuery(draft);
		return r.ok ? null : { error: r.error, pretty: formatQueryError(draft, r.error) };
	});

	const res = createQuery(() => ({ queryKey: ['search', q], queryFn: () => api('GET /search', { query: { q } }), enabled: q.trim().length > 0, retry: false }));
	/** A 400 from the server with the error position. */
	const serverProblem = $derived.by(() => {
		const e = res.error;
		if (!(e instanceof ApiRequestError) || e.code !== 'invalid_query') return null;
		const d = e.details as { start?: number; end?: number } | undefined;
		const err = { message: e.message, start: d?.start ?? 0, end: d?.end ?? q.length };
		return { error: err, pretty: formatQueryError(q, err) };
	});

	function go(nextQ: string, nextMode = mode) {
		const sp = new URLSearchParams();
		if (nextQ.trim()) sp.set('q', nextQ.trim());
		if (nextMode === 'query') sp.set('mode', 'query');
		goto(`/search${sp.size ? '?' + sp : ''}`, { keepFocus: true });
	}
	function submit(e?: SubmitEvent) {
		e?.preventDefault();
		if (mode === 'query' && localProblem) return;
		go(draft);
	}
	function switchMode(m: 'basic' | 'query') {
		// Plain words become a text search when switching to the query language.
		const next = m === 'query' && draft.trim() && !parseQuery(draft).ok ? `text ~ "${draft.trim().replace(/"/g, '')}"` : draft;
		draft = next;
		go(next, m);
	}
</script>

<svelte:head><title>{q ? `${q} · ` : ''}Search · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-3xl overflow-auto p-6 max-sm:p-4">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Search</h1>
		<div class="ml-auto flex rounded-md border border-line p-0.5 text-sm" role="group" aria-label="Search mode">
			<button class="rounded-sm px-3 py-1 {mode === 'basic' ? 'bg-selected font-semibold' : 'hover:bg-hover'}" aria-pressed={mode === 'basic'} onclick={() => switchMode('basic')}>Words</button>
			<button class="rounded-sm px-3 py-1 {mode === 'query' ? 'bg-selected font-semibold' : 'hover:bg-hover'}" aria-pressed={mode === 'query'} onclick={() => switchMode('query')}>Query</button>
		</div>
	</div>
	{#if mode === 'basic'}
		<form role="search" class="relative mb-6" onsubmit={submit}>
			<Search size={16} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input h-10 pl-8 text-md" placeholder="Search by title or key, for example APP-12" aria-label="Search work items" bind:value={draft} autofocus />
		</form>
	{:else}
		<form role="search" class="mb-6 flex flex-col gap-2" onsubmit={submit}>
			<QueryInput bind:value={draft} ctx={qctx} problem={localProblem ?? (draft === q ? serverProblem : null)} label="Search query" multiline onsubmit={() => submit()} />
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn btn-primary btn-sm" type="submit" disabled={!!localProblem || !draft.trim()}>Search</button>
				<span class="text-xs text-muted">Fields like <code class="font-mono">status</code>, <code class="font-mono">assignee</code>, <code class="font-mono">labels</code>; <code class="font-mono">AND</code>, <code class="font-mono">OR</code>, <code class="font-mono">ORDER BY</code>. Press Tab to accept a suggestion, Ctrl or Cmd plus Enter to search.</span>
			</div>
		</form>
	{/if}
	{#if q.trim()}
		<div class="mb-2 flex items-center">
			{#if res.data}<p class="text-sm text-muted" aria-live="polite">{res.data.results.length} results{res.data.partial ? ' (some spaces could not be searched)' : ''}</p>{/if}
			<button class="btn btn-subtle btn-sm ml-auto" onclick={() => (saveOpen = true)} disabled={mode === 'query' && !!serverProblem}><Bookmark size={14} /> Save as filter</button>
		</div>
	{/if}
	{#if !q.trim()}
		<p class="text-muted">{mode === 'basic' ? 'Type a few words from a title, or a key like APP-12.' : 'Write a query, for example: type = Bug AND statusCategory != Done ORDER BY priority DESC'}</p>
	{:else if res.isPending}
		<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-12"></div>{/each}</div>
	{:else if serverProblem}
		<p class="text-muted">Fix the query above to see results.</p>
	{:else if res.isError}
		<p class="mb-2">Search failed. {res.error.message}</p>
		<button class="btn btn-secondary" onclick={() => res.refetch()}>Try again</button>
	{:else if res.data.results.length === 0}
		<p class="text-muted">Nothing matches “{q}”.</p>
	{:else}
		<ul class="divide-y divide-line rounded-md border border-line">
			{#each res.data.results as r (r.item.id)}
				<li>
					<a href={`/s/${r.spaceKey}/backlog?item=${r.item.number}`} class="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
						<TypeIcon type={r.item.type} />
						<span class="w-20 shrink-0 font-mono text-xs text-muted {r.item.state === 'CLOSED' ? 'line-through' : ''}">{r.item.key}</span>
						<span class="min-w-0 flex-1 truncate">{r.item.title}</span>
						<span class="text-xs text-muted max-sm:hidden">{timeAgo(r.item.updatedAt)}</span>
						{#if r.item.assignees[0]}<Avatar user={r.item.assignees[0]} size={22} />{/if}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</main>

<SaveFilterDialog bind:open={saveOpen} query={q} />
