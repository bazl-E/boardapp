<!--
	Repository board: any GitHub repository's issues as a board (shared/src/repoBoard.ts). The website forwards
	boardapp.example.com/owner/repo here, so swapping github.com for the website's address opens a repository's board.
	Signed out it is read-only (public repositories); signed in, moves, comments and new issues go to GitHub.
	Open and closed issues load a page at a time with GitHub's real totals; search, label and assignee filters run on
	GitHub, so they reach every issue, not only the loaded ones.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { createInfiniteQuery, createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api, ApiRequestError } from '#lib/api.js';
	import { isTyping, ui } from '#lib/ui.svelte.js';
	import { errorText, toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import RepoCard from '#lib/repo/RepoCard.svelte';
	import RepoIssuePanel from '#lib/repo/RepoIssuePanel.svelte';
	import {
		boardKey,
		canMove,
		columns,
		filterIssues,
		issueFromRest,
		issueKey,
		listCounts,
		listKey,
		mergePages,
		NO_FILTER,
		patchIssues,
		repoSignIn,
		restoreLists,
		snapshotLists,
		type IssuePages,
		type ListCount,
		type RepoFilter
	} from '#lib/repo/board.js';
	import {
		REPO_COLUMNS,
		REPO_SEARCH_MAX,
		applyRepoWrite,
		closedNotPlanned,
		repoColumn,
		repoMove,
		repoMoveText,
		type RepoColumn,
		type RepoIssue,
		type RepoIssueDetail,
		type RepoIssueFilter,
		type RepoIssuePage,
		type RepoIssueState,
		type RepoIssueWrite
	} from '@boardapp/shared/repoBoard';
	import { ExternalLink, Info, Lock, LogIn, Plus, Search } from '@lucide/svelte';

	const owner = $derived(page.params.owner ?? '');
	const repo = $derived(page.params.repo ?? '');
	const openN = $derived(issueFromRest(page.params.rest));
	const base = $derived(`/gh/${owner}/${repo}`);

	const qc = useQueryClient();
	const board = createQuery(() => ({
		queryKey: boardKey(owner, repo),
		queryFn: () => api('GET /gh/:owner/:repo', { params: { owner, repo } }),
		staleTime: 60_000
	}));
	const b = $derived(board.data);
	const viewer = $derived(b?.viewer);
	const movable = $derived(canMove(viewer?.permission));
	const fullName = $derived(b?.repo.fullName ?? `${owner}/${repo}`);

	let filter = $state<RepoFilter>({ ...NO_FILTER });
	/** Search text goes to GitHub a moment after typing stops (or on Enter). */
	let searchText = $state('');
	$effect(() => {
		const v = filter.q.trim();
		const t = setTimeout(() => (searchText = v), 350);
		return () => clearTimeout(t);
	});
	const serverFilter = $derived<RepoIssueFilter>({
		...(searchText ? { q: searchText } : {}),
		...(filter.label ? { label: filter.label } : {}),
		...(filter.assignee ? { assignee: filter.assignee } : {})
	});
	const filtered = $derived(Object.keys(serverFilter).length > 0);

	/** One state's issues, a page at a time. While a new filter loads, the cards of the last one stay (same repository only). */
	const listOf = (state: RepoIssueState) =>
		createInfiniteQuery<RepoIssuePage, Error, IssuePages, ReturnType<typeof listKey>, number>(() => ({
			queryKey: listKey(owner, repo, state, serverFilter),
			queryFn: ({ pageParam }) => api('GET /gh/:owner/:repo/issues', { params: { owner, repo }, query: { state, page: pageParam, ...serverFilter } }),
			initialPageParam: 1,
			getNextPageParam: (last) => last.nextPage ?? undefined,
			staleTime: 60_000,
			placeholderData: (prev, prevQuery) =>
				prevQuery?.queryKey[1] === owner.toLowerCase() && prevQuery.queryKey[2] === repo.toLowerCase() ? prev : undefined
		}));
	const openList = listOf('open');
	const closedList = listOf('closed');
	const issues = $derived(mergePages(openList.data, closedList.data));
	const count = $derived(listCounts(openList.data, closedList.data));
	const listsPending = $derived(openList.isPending || closedList.isPending);
	const listError = $derived(!openList.data ? openList.error : !closedList.data ? closedList.error : null);
	const searching = $derived((openList.isPlaceholderData || closedList.isPlaceholderData) && (openList.isFetching || closedList.isFetching));
	const capped = $derived([openList.data, closedList.data].some((d) => d?.pages.at(-1)?.capped));

	// Search text is matched on GitHub (titles, bodies and comments); labels and assignees also here, so a change made
	// on this page (unassigning someone) takes the card out of a filtered view at once.
	const shown = $derived(filterIssues(issues, { ...filter, q: '' }));
	const cols = $derived(columns(shown));
	const byName = (x: string, y: string) => x.localeCompare(y);
	const labels = $derived([...new Set([...(b?.labels ?? []), ...issues.flatMap((i) => i.labels.map((l) => l.name)), ...(filter.label ? [filter.label] : [])])].sort(byName));
	const people = $derived(
		[...new Set([...issues.flatMap((i) => i.assignees.map((a) => a.login)), ...(viewer?.login ? [viewer.login] : []), ...(filter.assignee && filter.assignee !== '-' ? [filter.assignee] : [])])].sort(byName)
	);
	const hiddenNotPlanned = $derived(filter.notPlanned ? 0 : issues.filter(closedNotPlanned).length);
	const summary = $derived(openN == null ? undefined : issues.find((i) => i.number === openN));

	const fmt = (n: number) => n.toLocaleString('en-US');
	const part = (c: ListCount, word: string) => (c.total == null ? `${fmt(c.loaded)} ${word}` : `${fmt(c.loaded)} of ${fmt(c.total)} ${word}`);
	const countText = $derived(
		searching ? 'Searching GitHub…' : `Showing ${part(count.open, 'open')} and ${part(count.closed, 'closed')} issues${filtered ? ' that match' : ''}`
	);

	/** Done cards come from the closed list; To do and In progress from the open one. */
	const listFor = (c: RepoColumn) => (c === 'done' ? closedList : openList);
	const stateFor = (c: RepoColumn): RepoIssueState => (c === 'done' ? 'closed' : 'open');
	async function loadMore(c: RepoColumn) {
		const r = await listFor(c).fetchNextPage();
		if (r.isError) toastError(r.error, `More ${stateFor(c)} issues did not load`);
	}
	function searchNow(e: KeyboardEvent) {
		if (e.key === 'Enter') searchText = filter.q.trim();
	}

	function openIssue(n: number, e?: MouseEvent) {
		if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)) return;
		e?.preventDefault();
		goto(`${base}/issues/${n}`, { reset: false });
	}
	function closeIssue() {
		const n = openN;
		goto(base, { reset: false }).then(() => document.querySelector<HTMLElement>(`[data-issue="${n}"]`)?.focus());
	}

	/* ---------- changes ---------- */

	function signInPrompt(what: string) {
		toast(`Sign in with GitHub to ${what}. Changes go straight to the issues on GitHub.`, 'info', { label: 'Sign in', run: () => (location.href = repoSignIn(page.url.pathname)) });
	}

	/** Apply a change at once, send it to GitHub, and put it back if GitHub refuses. */
	async function write(i: RepoIssue, w: RepoIssueWrite, to: RepoColumn | null) {
		const me = ui.me?.user;
		if (!me) return signInPrompt('change issues');
		const before = snapshotLists(qc, owner, repo);
		const swap = (next: RepoIssue) => patchIssues(qc, owner, repo, (x) => (x.number === i.number ? next : x));
		swap(applyRepoWrite(i, w, me));
		try {
			const saved = await api('PATCH /gh/:owner/:repo/issues/:n', { params: { owner, repo, n: i.number }, body: w });
			swap(saved);
			qc.setQueryData<RepoIssueDetail>(issueKey(owner, repo, i.number), (old) => (old ? { ...old, ...saved } : old));
			toast(to ? repoMoveText(i, w, to) : `#${i.number} ${w.assignees?.includes(me.login) ? 'assigned to you' : 'updated'}.`, 'success');
		} catch (e) {
			restoreLists(qc, before);
			toastError(e, `#${i.number} was not changed`);
		}
	}

	/* ---------- drag and drop ---------- */

	let dragN = $state<number | null>(null);
	let overCol = $state<RepoColumn | null>(null);

	function dragStart(i: RepoIssue, e: DragEvent) {
		if (!viewer?.signedIn) {
			e.preventDefault();
			return signInPrompt('move cards');
		}
		if (!movable) {
			e.preventDefault();
			return toast(`Moving cards needs write access to ${fullName}. You can still comment and open issues.`, 'info');
		}
		dragN = i.number;
		e.dataTransfer?.setData('text/plain', `#${i.number}`);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}
	function dragEnd() {
		dragN = null;
		overCol = null;
	}
	function drop(to: RepoColumn) {
		const i = issues.find((x) => x.number === dragN);
		const me = viewer?.login;
		dragEnd();
		if (!i || !me) return;
		const w = repoMove(i, to, me);
		if (w) void write(i, w, to);
	}

	/* ---------- new issue ---------- */

	let createOpen = $state(false);
	let newTitle = $state('');
	let newBody = $state('');
	let creating = $state(false);
	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (!newTitle.trim() || creating) return;
		creating = true;
		try {
			const i = await api('POST /gh/:owner/:repo/issues', { params: { owner, repo }, body: { title: newTitle.trim(), ...(newBody.trim() ? { body: newBody } : {}) } });
			// First in the unfiltered open list, which counts one more.
			qc.setQueryData<IssuePages>(listKey(owner, repo, 'open', {}), (d) =>
				d ? { ...d, pages: d.pages.map((p, k) => (k ? p : { ...p, issues: [i, ...p.issues], total: p.total == null ? null : p.total + 1 })) } : d
			);
			createOpen = false;
			newTitle = newBody = '';
			toast(`Opened #${i.number} on GitHub.`, 'success');
			openIssue(i.number);
		} catch (err) {
			toastError(err, 'The issue was not opened');
		} finally {
			creating = false;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && openN != null && !isTyping(e) && !document.querySelector('[role="dialog"]')) {
			e.preventDefault();
			closeIssue();
		}
	}

	const emptyText: Record<RepoColumn, string> = { todo: 'Nothing waiting.', inprogress: 'Nobody is on anything.', done: 'Nothing closed lately.' };
	const title = $derived(summary ? `#${summary.number} ${summary.title} · ${fullName}` : `${fullName} · boardapp`);
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window onkeydown={onKey} />

<div class="flex min-h-0 min-w-0 flex-1">
	<main class="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={`Issues of ${fullName}`}>
		{#if board.isPending}
			<div class="flex flex-col gap-3 px-4 pt-4" aria-busy="true">
				<div class="skeleton h-7 w-64"></div>
				<div class="skeleton h-4 w-96 max-w-full"></div>
				<div class="mt-2 flex gap-3">
					{#each REPO_COLUMNS as c (c.id)}<div class="w-column flex flex-col gap-2 rounded-md bg-sunken p-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-16 bg-hover"></div>{/each}</div>{/each}
				</div>
			</div>
		{:else if board.isError || !b}
			{@const notFound = board.error instanceof ApiRequestError && board.error.status === 404}
			<div class="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center">
				<h1 class="text-lg font-semibold">{notFound ? `${owner}/${repo} did not open` : 'The board did not load'}</h1>
				<p class="text-muted">{errorText(board.error)}</p>
				{#if notFound && !ui.me}
					<a class="btn btn-primary" href={repoSignIn(page.url.pathname)} data-sveltekit-reload><LogIn size={16} /> Sign in with GitHub</a>
				{:else if !notFound}
					<button class="btn btn-primary" onclick={() => board.refetch()}>Try again</button>
				{/if}
				<a class="text-sm text-link underline" href={`https://github.com/${owner}/${repo}`} target="_blank" rel="noopener noreferrer">Open it on GitHub</a>
			</div>
		{:else}
			<header class="flex flex-col gap-3 px-4 pt-4 pb-3">
				<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
					<Avatar user={{ login: b.repo.owner, avatarUrl: b.repo.ownerAvatarUrl }} size={28} />
					<h1 class="min-w-0 text-xl font-semibold">
						<span class="font-normal text-muted">{b.repo.owner} /</span>
						{b.repo.name}
					</h1>
					{#if b.repo.private}<span class="flex items-center gap-1 rounded-pill border border-line px-2 py-0.5 text-xs text-muted"><Lock size={12} /> Private</span>{/if}
					<span class="flex-1"></span>
					<a class="btn btn-subtle" href={b.repo.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /><span class="max-sm:hidden">Open on GitHub</span></a>
					{#if b.repo.hasIssues}
						{#if viewer?.signedIn}
							<button class="btn btn-primary" onclick={() => (createOpen = true)}><Plus size={16} /> New issue</button>
						{:else}
							<a class="btn btn-primary" href={repoSignIn(page.url.pathname)} data-sveltekit-reload><Plus size={16} /> New issue</a>
						{/if}
					{/if}
				</div>
				{#if b.repo.description}<p class="max-w-3xl text-muted">{b.repo.description}</p>{/if}

				{#if !viewer?.signedIn}
					<p class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-text" data-testid="repo-banner">
						<Info size={16} class="shrink-0" />
						<span class="min-w-0 flex-1">You are viewing this board read-only. Sign in with GitHub to move cards, comment and open issues.</span>
						<a class="btn btn-primary btn-sm" href={repoSignIn(page.url.pathname)} data-sveltekit-reload>Sign in with GitHub</a>
					</p>
				{:else if viewer.space}
					<p class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-text" data-testid="repo-banner">
						<Info size={16} class="shrink-0" />
						<span class="min-w-0 flex-1">This repository is in the {viewer.space.key} space, with sprints, custom fields and reports.</span>
						<a class="btn btn-secondary btn-sm" href={`/s/${viewer.space.key}/board`}>Open the space</a>
					</p>
				{:else if !movable}
					<p class="flex items-center gap-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-text" data-testid="repo-banner">
						<Info size={16} class="shrink-0" /> You can comment and open issues. Moving cards needs write access to this repository.
					</p>
				{:else}
					<p class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-text" data-testid="repo-banner">
						<Info size={16} class="shrink-0" />
						<span class="min-w-0 flex-1">Moving a card changes the issue on GitHub: Done closes it, In progress assigns you, To do unassigns it.</span>
						<a class="btn btn-secondary btn-sm" href="/spaces/new">Make it a space</a>
					</p>
				{/if}

				{#if b.repo.hasIssues}
					<div class="flex flex-wrap items-center gap-2" role="search">
						<label class="relative max-sm:w-full">
							<span class="sr-only">Search issues</span>
							<Search size={14} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
							<input class="input h-8 w-56 pl-7 max-sm:w-full" type="search" placeholder="Search all issues or #number" bind:value={filter.q} onkeydown={searchNow} />
						</label>
						{#if labels.length}
							<select class="select h-8" aria-label="Label" bind:value={filter.label}>
								<option value="">Any label</option>
								{#each labels as l (l)}<option value={l}>{l}</option>{/each}
							</select>
						{/if}
						<select class="select h-8" aria-label="Assignee" bind:value={filter.assignee}>
							<option value="">Anyone</option>
							<option value="-">Unassigned</option>
							{#each people as p (p)}<option value={p}>{p}</option>{/each}
						</select>
						{#if hiddenNotPlanned || filter.notPlanned}
							<label class="flex items-center gap-1.5 text-sm"><input type="checkbox" bind:checked={filter.notPlanned} /> Show not planned</label>
						{/if}
						{#if filtered || filter.q}<button class="btn btn-subtle btn-sm" onclick={() => ((filter = { ...NO_FILTER, notPlanned: filter.notPlanned }), (searchText = ''))}>Clear filters</button>{/if}
						<span class="ml-auto text-xs text-muted" aria-live="polite" data-testid="repo-count">
							{#if !listsPending}{countText}{#if capped && !searching}. GitHub's search shows the first {fmt(REPO_SEARCH_MAX)}: add words to narrow it.{/if}{/if}
						</span>
					</div>
				{/if}
			</header>

			{#if !b.repo.hasIssues}
				<div class="m-auto max-w-md p-6 text-center">
					<h2 class="text-lg font-semibold">Issues are turned off for this repository</h2>
					<p class="mt-2 text-muted">Its owner can turn them on in the repository's settings on GitHub.</p>
				</div>
			{:else if listsPending}
				<div class="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 pb-4" aria-busy="true">
					{#each REPO_COLUMNS as c (c.id)}<div class="w-column flex flex-col gap-2 rounded-md bg-sunken p-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-16 bg-hover"></div>{/each}</div>{/each}
				</div>
			{:else if listError}
				<div class="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center">
					<h2 class="text-lg font-semibold">The issues did not load</h2>
					<p class="text-muted">{errorText(listError)}</p>
					<button class="btn btn-primary" onclick={() => (openList.refetch(), closedList.refetch())}>Try again</button>
				</div>
			{:else}
				<div class="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 pb-4 transition-opacity {searching ? 'opacity-60' : ''}" data-testid="repo-board">
					{#each REPO_COLUMNS as c (c.id)}
						<section
							class="w-column flex min-h-0 flex-col rounded-md bg-sunken {overCol === c.id && dragN != null ? 'col-hover' : ''}"
							aria-label={`${c.name}, ${cols[c.id].length} issues`}
							data-col={c.id}
							ondragover={(e) => {
								if (dragN == null) return;
								e.preventDefault();
								overCol = c.id;
							}}
							ondragleave={(e) => {
								if (!e.currentTarget.contains(e.relatedTarget as Node | null)) overCol = null;
							}}
							ondrop={(e) => {
								e.preventDefault();
								drop(c.id);
							}}
						>
							<div class="flex h-10 shrink-0 items-center gap-2 px-3 text-muted">
								<h2 class="text-xs font-semibold tracking-wide uppercase">{c.name}</h2>
								<span class="text-xs tabular-nums" aria-hidden="true">{cols[c.id].length}</span>
							</div>
							<ul class="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2">
								{#each cols[c.id] as i (i.number)}
									<li>
										<RepoCard
											issue={i}
											href={`${base}/issues/${i.number}`}
											selected={openN === i.number}
											dragging={dragN === i.number}
											onopen={(e) => openIssue(i.number, e)}
											ondragstart={(e) => dragStart(i, e)}
											ondragend={dragEnd}
										/>
									</li>
								{:else}
									<li class="px-1 py-2 text-sm text-muted">{filtered ? 'No issues match.' : emptyText[c.id]}</li>
								{/each}
								{#if listFor(c.id).hasNextPage}
									<li class="pt-1">
										<button class="btn btn-subtle btn-sm w-full" onclick={() => loadMore(c.id)} disabled={listFor(c.id).isFetchingNextPage}>
											{listFor(c.id).isFetchingNextPage ? 'Loading…' : `Load more ${stateFor(c.id)} issues`}
										</button>
									</li>
								{/if}
							</ul>
						</section>
					{/each}
				</div>
			{/if}
		{/if}
	</main>

	{#if openN != null && viewer}
		<RepoIssuePanel {owner} {repo} n={openN} {summary} {viewer} onclose={closeIssue} onwrite={write} />
	{/if}
</div>

<Modal bind:open={createOpen} title={`New issue in ${fullName}`}>
	<form id="repo-new-issue" class="flex flex-col gap-3" onsubmit={create}>
		<label class="flex flex-col gap-1 text-sm">
			Title
			<input class="input" bind:value={newTitle} maxlength="256" required autofocus />
		</label>
		<label class="flex flex-col gap-1 text-sm">
			Description <span class="text-xs text-muted">Markdown works. Optional.</span>
			<textarea class="input min-h-32" bind:value={newBody}></textarea>
		</label>
	</form>
	{#snippet footer()}
		<button class="btn btn-subtle" type="button" onclick={() => (createOpen = false)}>Cancel</button>
		<button class="btn btn-primary" type="submit" form="repo-new-issue" disabled={!newTitle.trim() || creating}>{creating ? 'Opening…' : 'Open issue'}</button>
	{/snippet}
</Modal>
