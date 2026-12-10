<!-- Search across spaces. The query lives in ?q=; ?mode=query switches to the query language with autocomplete. -->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import { ApiRequestError, formatQueryError, parseQuery, type SpaceDetail } from '@boardapp/shared';
	import { createQueries, createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { fetchSpace, qk } from '#lib/queries.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { timeAgo } from '#lib/board.js';
	import QueryInput from '#lib/query/QueryInput.svelte';
	import { completionContext } from '#lib/query/context.js';
	import SaveFilterDialog from '#lib/filters/SaveFilterDialog.svelte';
	import { Bookmark, ListFilter, Search, X } from '@lucide/svelte';
	import { isFilterEmpty, makeItemFilter } from '@boardapp/shared';
	import { FILTER_PARAMS, decodeFilter, encodeFilter, menuFilterCount, toggleIn, type UrlFilter } from '#lib/filterUrl.js';
	import FilterPopover from '#lib/filters/FilterPopover.svelte';
	import BulkBar from '#lib/backlog/BulkBar.svelte';
	import { toCsv } from '#lib/backlog/bulk.js';
	import { compileMiniQuery } from '#lib/board.js';
	import { SvelteSet } from 'svelte/reactivity';
	import { Download } from '@lucide/svelte';
	import { ui } from '#lib/ui.svelte.js';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import ArchivedDialog from '#lib/item/ArchivedDialog.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { defaultFilterHref, defaultFilters } from '#lib/filters/defaults.js';
	import { recentViews } from '#lib/foryou/recent.js';

	// Inventory 77: list view (one row per result) or detail view (results on the left, the picked item open on the right).
	const view = $derived(page.url.searchParams.get('view') === 'detail' ? 'detail' : 'list');
	const pickedKey = $derived(page.url.searchParams.get('sel'));
	function setView(v: 'list' | 'detail') {
		const sp = new URLSearchParams(page.url.search);
		if (v === 'detail') sp.set('view', 'detail');
		else (sp.delete('view'), sp.delete('sel'));
		goto(`/search?${sp}`, { replace: true, reset: false });
	}
	function pick(key: string, e: MouseEvent) {
		if (view !== 'detail' || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		const sp = new URLSearchParams(page.url.search);
		sp.set('sel', key);
		goto(`/search?${sp}`, { replace: true, reset: false });
	}

	const q = $derived(page.url.searchParams.get('q') ?? '');
	const mode = $derived(page.url.searchParams.get('mode') === 'query' ? 'query' : 'basic');

	// Autocomplete values come from the spaces you can open (details are usually cached already).
	const spaces = createQuery(() => ({ queryKey: qk.spaces, queryFn: () => api('GET /spaces') }));
	const details = createQueries(() => ({
		queries: (spaces.data?.spaces ?? []).slice(0, 8).map((s) => ({ queryKey: qk.space(s.id), queryFn: () => fetchSpace(s.id), staleTime: 300_000 }))
	}));
	const loaded = $derived(details.map((d) => d.data).filter((d): d is SpaceDetail => !!d));

	// Basic mode narrows the word results with the board's filters (Reporter, Created, Updated, Resolution, Watching, Story points).
	// They share the board's URL params; `q` stays the search words.
	const sf = $derived<UrlFilter>({ ...decodeFilter(page.url.searchParams), text: undefined });
	const sfCount = $derived(menuFilterCount(sf));
	function patchSf(p: Partial<UrlFilter>) {
		const sp = encodeFilter({ ...sf, ...p }, new URLSearchParams(page.url.search));
		if (q) sp.set('q', q);
		goto(`/search${sp.size ? '?' + sp : ''}`, { replace: true, reset: false });
	}
	const reporters = $derived.by(() => {
		const m = new Map<string, NonNullable<NonNullable<typeof res.data>['results'][number]['item']['author']>>();
		for (const r of res.data?.results ?? []) if (r.item.author) m.set(r.item.author.login, r.item.author);
		return [...m.values()].sort((a, b) => a.login.localeCompare(b.login));
	});
	const results = $derived.by(() => {
		const all = res.data?.results ?? [];
		if (mode !== 'basic' || (isFilterEmpty(sf) && !sf.query?.trim())) return all;
		const pred = makeItemFilter(sf, { me: ui.me?.user.login });
		let out = all.filter((r) => pred(r.item));
		if (sf.query?.trim() && filterSpace) {
			const qf = compileMiniQuery(sf.query, filterSpace, ui.me?.user.login, out.map((r) => r.item));
			out = out.filter((r) => qf(r.item));
		}
		return out;
	});
	// The Filter popover's field values come from the space of the results (the first one when they span several).
	const filterSpace = $derived.by(() => {
		const key = res.data?.results[0]?.spaceKey;
		return key ? loaded.find((d) => d.key === key) : loaded[0];
	});
	const setSf = (next: UrlFilter) => {
		const sp = encodeFilter({ ...next, text: undefined }, new URLSearchParams(page.url.search));
		if (q) sp.set('q', q);
		goto(`/search${sp.size ? '?' + sp : ''}`, { replace: true, reset: false });
	};

	/* export the results as CSV (inventory 29) */
	function exportCsv() {
		const status = (r: (typeof results)[number]) => loaded.find((d) => d.key === r.spaceKey)?.statuses.find((x) => x.id === r.item.statusId)?.name ?? '';
		const rows = [
			['Key', 'Summary', 'Work type', 'Status', 'Assignee', 'Points', 'Sprint', 'Version', 'Labels', 'Updated', 'Space'],
			...results.map((r) => [
				r.item.key,
				r.item.title,
				r.item.type ?? '',
				status(r),
				r.item.assignees.map((a) => a.login).join(' '),
				r.item.points ?? '',
				loaded.find((d) => d.key === r.spaceKey)?.sprints.find((x) => x.id === r.item.sprintId)?.title ?? '',
				r.item.milestone ?? '',
				r.item.labels.map((l) => l.name).join(' '),
				r.item.updatedAt,
				r.spaceKey
			])
		];
		const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = `search-${new Date().toISOString().slice(0, 10)}.csv`;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/* archived items (hidden from search results): GET /spaces/:sid/archived through the item view's dialog */
	let archivedOpen = $state(false);
	let archivedSid = $state('');
	const archivedSpace = $derived(loaded.find((d) => d.id === archivedSid) ?? filterSpace ?? loaded[0]);

	/* bulk edit from the results (inventory 30): one space at a time */
	const selected = new SvelteSet<string>();
	const selSpaceKey = $derived(results.find((r) => selected.has(r.item.id))?.spaceKey);
	const selSpace = $derived(selSpaceKey ? loaded.find((d) => d.key === selSpaceKey) : undefined);
	const selItems = $derived(results.filter((r) => r.spaceKey === selSpaceKey).map((r) => r.item));
	function toggleSel(r: (typeof results)[number]) {
		if (selected.has(r.item.id)) selected.delete(r.item.id);
		else {
			if (selSpaceKey && r.spaceKey !== selSpaceKey) selected.clear();
			selected.add(r.item.id);
		}
	}
	$effect(() => {
		void q;
		selected.clear();
	});
	let draft = $state('');
	let saveOpen = $state(false);
	$effect(() => {
		draft = q;
	});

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
		// A new search in basic mode keeps the filters.
		if (nextMode === 'basic') for (const p of FILTER_PARAMS) if (p !== 'q' && page.url.searchParams.get(p)) sp.set(p, page.url.searchParams.get(p)!);
		if (nextQ.trim()) sp.set('q', nextQ.trim());
		if (nextMode === 'query') sp.set('mode', 'query');
		goto(`/search${sp.size ? '?' + sp : ''}`, { reset: false });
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

<main class="mx-auto w-full {view === 'detail' ? 'max-w-6xl' : 'max-w-3xl'} overflow-auto p-6 max-sm:p-4">
	<div class="mb-4 flex flex-wrap items-center gap-3">
		<h1 class="text-xl">Search</h1>
		{#if loaded.length}
			<div class="flex items-center gap-1">
				{#if loaded.length > 1}
					<select class="input h-7 w-auto text-sm" aria-label="Space for archived items" value={archivedSpace?.id ?? ''} onchange={(e) => (archivedSid = e.currentTarget.value)}>
						{#each loaded as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
					</select>
				{/if}
				<button class="btn btn-sm {archivedOpen ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={archivedOpen} onclick={() => (archivedOpen = !archivedOpen)}>Show archived</button>
			</div>
		{/if}
		<Menu label="Default filters" triggerClass="btn btn-subtle btn-sm ml-auto" width="w-56">
			{#snippet trigger()}<ListFilter size={14} />Default filters{/snippet}
			{#snippet children(close)}
				{#each defaultFilters(recentViews().map((r) => r.key)) as f (f.id)}
					<a role="menuitem" class="menu-item" href={defaultFilterHref(f)} onclick={close}>{f.name}</a>
				{/each}
			{/snippet}
		</Menu>
		<div class="flex rounded-md border border-line p-0.5 text-sm" role="group" aria-label="Search mode">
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
		<div class="-mt-4 mb-4 flex flex-wrap items-center gap-2">
			<button class="btn btn-sm {sf.reporters?.includes('me') ? 'bg-selected text-link' : 'btn-subtle'}" aria-pressed={sf.reporters?.includes('me') ?? false} onclick={() => patchSf({ reporters: toggleIn(sf.reporters, 'me') })}>Reported by me</button>
			{#if filterSpace}
				<FilterPopover space={filterSpace} items={(res.data?.results ?? []).map((r) => r.item)} f={sf} set={setSf} count={sfCount} showSprints />
			{/if}
			{#if !isFilterEmpty(sf) || sf.query}<button class="btn btn-sm btn-subtle" onclick={() => patchSf(Object.fromEntries(Object.keys(sf).map((k) => [k, undefined])))}><X size={14} /> Clear filters</button>{/if}
		</div>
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
		<div class="mb-2 flex flex-wrap items-center gap-1">
			{#if res.data}<p class="text-sm text-muted" aria-live="polite">{results.length} results{res.data.partial ? ' (some spaces could not be searched)' : ''}</p>{/if}
			<div class="ml-auto flex rounded-md border border-line p-0.5 text-sm" role="group" aria-label="Results view">
				<button class="rounded-sm px-2 py-0.5 {view === 'list' ? 'bg-selected font-semibold' : 'hover:bg-hover'}" aria-pressed={view === 'list'} onclick={() => setView('list')}>List view</button>
				<button class="rounded-sm px-2 py-0.5 {view === 'detail' ? 'bg-selected font-semibold' : 'hover:bg-hover'}" aria-pressed={view === 'detail'} onclick={() => setView('detail')}>Detail view</button>
			</div>
			<button class="btn btn-subtle btn-sm" onclick={exportCsv} disabled={!results.length}><Download size={14} /> Export CSV</button>
			<button class="btn btn-subtle btn-sm" onclick={() => (saveOpen = true)} disabled={mode === 'query' && !!serverProblem}><Bookmark size={14} /> Save as filter</button>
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
	{:else if results.length === 0}
		<p class="text-muted">Nothing matches “{q}”.</p>
	{:else}
		{@const picked = view === 'detail' ? (results.find((x) => x.item.key === pickedKey) ?? results[0]) : undefined}
		{@const pickedSpace = picked ? loaded.find((d) => d.key === picked.spaceKey) : undefined}
		<div class={view === 'detail' ? 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-4 max-md:grid-cols-1' : ''}>
		<ul class="divide-y divide-line rounded-md border border-line">
			{#each results as r (r.item.id)}
				<li class="flex items-center {selected.has(r.item.id) ? 'bg-selected' : ''}">
					<input type="checkbox" class="ml-3" aria-label={`Select ${r.item.key}`} checked={selected.has(r.item.id)} onchange={() => toggleSel(r)} />
					<a href={`/s/${r.spaceKey}/backlog?item=${r.item.number}`} class="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 hover:bg-hover {view === 'detail' && pickedKey === r.item.key ? 'bg-hover' : ''}" aria-current={view === 'detail' && pickedKey === r.item.key ? 'true' : undefined} onclick={(e) => pick(r.item.key, e)}>
						<TypeIcon type={r.item.type} />
						<ItemKey itemKey={r.item.key} compact done={r.item.state === 'CLOSED'} class="min-w-20 shrink-0" />
						<span class="min-w-0 flex-1 truncate">{r.item.title}</span>
						{#if view === 'list'}<span class="max-md:hidden"><StatusLozenge status={loaded.find((d) => d.key === r.spaceKey)?.statuses.find((x) => x.id === r.item.statusId)} /></span>{/if}
						<span class="text-xs text-muted max-sm:hidden">{timeAgo(r.item.updatedAt)}</span>
						{#if r.item.assignees[0]}<Avatar user={r.item.assignees[0]} size={22} />{/if}
					</a>
				</li>
			{/each}
		</ul>
		{#if picked}
			<section class="sticky top-0 rounded-md border border-line bg-raised p-4" aria-label={`${picked.item.key} details`}>
				<div class="mb-1 flex items-center gap-2 text-sm text-muted"><TypeIcon type={picked.item.type} /><span class="font-mono">{picked.item.key}</span><span>{picked.item.type ?? ''}</span></div>
				<h2 class="mb-3 text-lg">{picked.item.title}</h2>
				<dl class="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
					<dt class="text-muted">Status</dt><dd><StatusLozenge status={pickedSpace?.statuses.find((x) => x.id === picked.item.statusId)} /></dd>
					<dt class="text-muted">Assignee</dt><dd class="flex items-center gap-1.5">{#if picked.item.assignees[0]}<Avatar user={picked.item.assignees[0]} size={20} />{picked.item.assignees.map((a) => a.name ?? a.login).join(', ')}{:else}<span class="text-muted">Unassigned</span>{/if}</dd>
					<dt class="text-muted">Priority</dt><dd>{pickedSpace?.priorities.find((x) => x.id === picked.item.priorityId)?.name ?? 'None'}</dd>
					<dt class="text-muted">Sprint</dt><dd>{pickedSpace?.sprints.find((x) => x.id === picked.item.sprintId)?.title ?? 'Backlog'}</dd>
					<dt class="text-muted">Story points</dt><dd>{picked.item.points ?? 'None'}</dd>
					<dt class="text-muted">Labels</dt><dd>{picked.item.labels.map((l) => l.name).join(', ') || 'None'}</dd>
					<dt class="text-muted">Space</dt><dd>{pickedSpace?.name ?? picked.spaceKey}</dd>
					<dt class="text-muted">Updated</dt><dd>{timeAgo(picked.item.updatedAt)}</dd>
				</dl>
				<a class="btn btn-secondary btn-sm mt-4" href={`/s/${picked.spaceKey}/item/${picked.item.number}`}>Open {picked.item.key}</a>
			</section>
		{/if}
		</div>
	{/if}
</main>

<SaveFilterDialog bind:open={saveOpen} query={q} />
{#if archivedSpace}<ArchivedDialog bind:open={archivedOpen} sid={archivedSpace.id} />{/if}



{#if selSpace}
	<BulkBar
		sid={selSpace.id}
		space={selSpace}
		{selected}
		people={[...new Map(selItems.flatMap((i) => i.assignees).map((a) => [a.login, a])).values()]}
		items={selItems}
		rank={false}
		ondone={() => res.refetch()}
	/>
{/if}
