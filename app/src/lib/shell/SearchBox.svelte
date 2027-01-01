<!-- Top bar search with a dropdown: recently viewed items while empty, live results while typing (items the app has
     already loaded first, then the server after a short pause), and a link to search with a query. -->
<script lang="ts">
	import type { Item, Space } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { ui } from '#lib/ui.svelte.js';
	import { RECENT_EVENT, recentViews, type RecentView } from '#lib/foryou/recent.js';
	import { itemHref, matchLoaded, mergeSuggestions, type Suggestion } from '#lib/shell/navMenus.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import { Code, History, Search } from '@lucide/svelte';

	let { spaces = [] }: { spaces?: Space[] } = $props();
	const qc = useQueryClient();
	let q = $state('');
	let open = $state(false);
	let inputEl: HTMLInputElement | undefined = $state();
	let root: HTMLDivElement | undefined = $state();

	$effect(() => {
		if (ui.searchFocus) inputEl?.focus();
	});

	let recent = $state<RecentView[]>([]);
	$effect(() => {
		const again = () => (recent = recentViews());
		again();
		window.addEventListener(RECENT_EVENT, again);
		return () => window.removeEventListener(RECENT_EVENT, again);
	});

	// Debounced server search: 250 ms after the last key, two characters or more.
	let debounced = $state('');
	$effect(() => {
		const t = q.trim();
		if (t.length < 2) return void (debounced = '');
		const id = setTimeout(() => (debounced = t), 250);
		return () => clearTimeout(id);
	});
	const remote = createQuery(() => ({
		queryKey: ['search-live', debounced],
		queryFn: () => api('GET /search', { query: { q: debounced } }),
		enabled: open && debounced.length >= 2,
		staleTime: 30_000,
		retry: false
	}));

	/** Items of every space the app has loaded (board, backlog, list), read from the query cache. */
	function loaded(): { spaceKey: string; items: Item[] }[] {
		return spaces
			.map((s) => ({ spaceKey: s.key, items: qc.getQueryData<Item[]>(qk.items(s.id)) ?? [] }))
			.filter((x) => x.items.length);
	}
	const local = $derived(open && q.trim() ? matchLoaded(loaded(), q) : []);
	const fromServer = $derived<Suggestion[]>(
		debounced && debounced === q.trim()
			? (remote.data?.results ?? []).map((r) => ({ key: r.item.key, title: r.item.title, spaceKey: r.spaceKey, href: itemHref(r.spaceKey, r.item.key), type: r.item.type, closed: r.item.state === 'CLOSED' }))
			: []
	);
	const results = $derived(mergeSuggestions(local, fromServer));
	const recentShown = $derived(recent.slice(0, 6));
	/** Every option in order, for arrow keys: items, then the two search links. */
	const options = $derived<{ href: string; label: string }[]>([
		...(q.trim() ? results.map((r) => ({ href: r.href, label: `${r.key} ${r.title}` })) : recentShown.map((r) => ({ href: r.href, label: r.key }))),
		...(q.trim() ? [{ href: `/search?q=${encodeURIComponent(q.trim())}`, label: 'all' }] : []),
		{ href: `/search?mode=query${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`, label: 'query' }
	]);
	// The picked option is kept by its address, so it stays picked when the server's results arrive; typing clears it.
	let picked = $state<string | null>(null);
	const active = $derived(picked === null ? -1 : options.findIndex((o) => o.href === picked));
	$effect(() => {
		q;
		picked = null;
	});
	const pick = (i: number) => (picked = options[i]?.href ?? null);

	function close() {
		open = false;
		picked = null;
	}
	function go(href: string) {
		close();
		inputEl?.blur();
		goto(href);
	}
	function submit(e: SubmitEvent) {
		e.preventDefault();
		const opt = options[active];
		if (opt) return go(opt.href);
		go(`/search?q=${encodeURIComponent(q.trim())}`);
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			open = true;
			pick(Math.min(options.length - 1, active + 1));
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			pick(active - 1);
		} else if (e.key === 'Escape' && open) {
			e.stopPropagation();
			close();
		}
	}
	function onDoc(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) close();
	}
	const optId = (i: number) => `search-opt-${i}`;
	const qi = $derived(options.length - 1);
</script>

<svelte:document onclick={onDoc} />

<div class="relative ml-auto w-72 max-md:w-40 max-sm:hidden" bind:this={root}>
	<form role="search" onsubmit={submit}>
		<Search size={16} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
		<input
			bind:this={inputEl}
			bind:value={q}
			class="input pl-8"
			placeholder="Search work items"
			aria-label="Search work items"
			aria-keyshortcuts="/"
			role="combobox"
			aria-expanded={open}
			aria-controls="search-dropdown"
			aria-autocomplete="list"
			aria-activedescendant={active >= 0 ? optId(active) : undefined}
			autocomplete="off"
			onfocus={() => (open = true)}
			oninput={() => (open = true)}
			onkeydown={onKey}
		/>
	</form>
	{#if open}
		<div id="search-dropdown" class="motion-pop z-dropdown absolute top-full right-0 mt-1 w-96 max-w-[calc(100vw-16px)] rounded-md border border-line bg-raised py-1 shadow-overlay" role="listbox" aria-label="Search suggestions">
			{#if !q.trim()}
				<div class="px-3 pt-1 pb-1 text-xs font-semibold text-muted">Recently viewed</div>
				{#each recentShown as r, i (r.key)}
					<a id={optId(i)} role="option" aria-selected={active === i} href={r.href} class="menu-item {active === i ? 'bg-hover' : ''}" onclick={(e) => (e.preventDefault(), go(r.href))}>
						<History size={14} class="shrink-0 text-muted" aria-hidden="true" />
						<span class="w-20 shrink-0 font-mono text-xs text-muted">{r.key}</span>
						<span class="truncate">{r.title ?? ''}</span>
					</a>
				{:else}
					<div class="px-3 py-2 text-sm text-muted">Items you open show up here.</div>
				{/each}
			{:else}
				<div class="px-3 pt-1 pb-1 text-xs font-semibold text-muted">Work items</div>
				{#each results as r, i (r.key)}
					<a id={optId(i)} role="option" aria-selected={active === i} href={r.href} class="menu-item {active === i ? 'bg-hover' : ''}" onclick={(e) => (e.preventDefault(), go(r.href))}>
						<TypeIcon type={r.type ?? null} label={false} />
						<span class="w-20 shrink-0 font-mono text-xs text-muted {r.closed ? 'line-through' : ''}">{r.key}</span>
						<span class="truncate">{r.title}</span>
					</a>
				{:else}
					<div class="px-3 py-2 text-sm text-muted" role="status">{remote.isFetching || debounced !== q.trim() ? 'Searching…' : 'No matching work items.'}</div>
				{/each}
				{@const all = results.length}
				<a id={optId(all)} role="option" aria-selected={active === all} href={options[all]?.href} class="menu-item border-t border-line {active === all ? 'bg-hover' : ''}" onclick={(e) => (e.preventDefault(), go(options[all]!.href))}>
					<Search size={14} class="text-muted" aria-hidden="true" />See all results for "{q.trim()}"
				</a>
			{/if}
			<a id={optId(qi)} role="option" aria-selected={active === qi} href={options[qi]?.href} class="menu-item {q.trim() ? '' : 'border-t border-line'} {active === qi ? 'bg-hover' : ''}" onclick={(e) => (e.preventDefault(), go(options[qi]!.href))}>
				<Code size={14} class="text-muted" aria-hidden="true" />Search with a query
			</a>
		</div>
	{/if}
</div>
