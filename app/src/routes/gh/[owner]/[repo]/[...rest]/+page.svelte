<!--
	Repository board: any GitHub repository's issues as a board (shared/src/repoBoard.ts). The website forwards
	boardapp.example.com/owner/repo here, so swapping github.com for the website's address opens a repository's board.
	Signed out it is read-only (public repositories); signed in, moves, comments and new issues go to GitHub.

	It looks and works like a space board: the sidebar (signed in), a header with Board and List tabs, the filter bar
	(search, people, Filter, Group, View), collapsible columns or swimlanes, Create at the bottom of To do, full screen.
	Open and closed issues load a page at a time with GitHub's real totals, and each column's Load more reads that
	column's issues only; search and the filters run on GitHub's
	search, so they reach every issue, not only the loaded ones.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { createInfiniteQuery, createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { SvelteSet } from 'svelte/reactivity';
	import { api, ApiRequestError } from '#lib/api.js';
	import { isTyping, ui } from '#lib/ui.svelte.js';
	import { errorText, toast, toastError } from '#lib/toast.svelte.js';
	import { copyText } from '#lib/item/quickActions.js';
	import { fadeQuick, fold, MOTION_MS, tabInk } from '#lib/ui/motion.js';
	import Modal from '#lib/ui/Modal.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import BoardMinimap from '#lib/board/BoardMinimap.svelte';
	import RepoCard from '#lib/repo/RepoCard.svelte';
	import RepoIssuePanel from '#lib/repo/RepoIssuePanel.svelte';
	import RepoFilterPopover from '#lib/repo/RepoFilterPopover.svelte';
	import RepoSidebar from '#lib/repo/RepoSidebar.svelte';
	import {
		boardKey,
		bucketOf,
		bucketsShown,
		bucketTotals,
		columnKey,
		columnTotal,
		BUCKETS,
		canMove,
		columns,
		facetCounts,
		filterCount,
		filterIssues,
		issueFromRest,
		issueKey,
		LANE_MODES,
		listCounts,
		listKey,
		leftAt,
		listsFor,
		loadRepoView,
		mergePages,
		NO_FILTER,
		originsOf,
		patchIssues,
		rankAuthors,
		rankPeople,
		recordOrigins,
		REPO_CARD_FIELDS,
		repoLanes,
		repoSignIn,
		restoreLists,
		saveRepoView,
		serverFilterOf,
		shortDate,
		snapshotLists,
		toggleIn,
		withColumns,
		type IssuePages,
		type ListCount,
		type RepoFilter,
		type RepoLaneMode,
		type RepoView
	} from '#lib/repo/board.js';
	import {
		REPO_COLUMNS,
		REPO_SEARCH_MAX,
		applyRepoWrite,
		closedBadge,
		repoMove,
		repoMoveText,
		type RepoColumn,
		type RepoIssue,
		type RepoIssueDetail,
		type RepoIssuePage,
		type RepoIssueState,
		type RepoIssueWrite
	} from '@boardapp/shared/repoBoard';
	import {
		Check,
		ChevronDown,
		ChevronRight,
		Columns3,
		Copy,
		Ellipsis,
		ExternalLink,
		Eye,
		ListFilter,
		Lock,
		LogIn,
		Maximize2,
		MessageSquare,
		Minimize2,
		Plus,
		Rows3,
		Search,
		SlidersHorizontal,
		Table2,
		X
	} from '@lucide/svelte';

	const owner = $derived(page.params.owner ?? '');
	const repo = $derived(page.params.repo ?? '');
	const openN = $derived(issueFromRest(page.params.rest));
	const base = $derived(`/gh/${owner}/${repo}`);
	const tab = $derived(page.url.searchParams.get('view') === 'list' ? 'list' : 'board');
	/** Kept when an issue opens or closes, so the List tab stays the List tab. */
	const keep = $derived(tab === 'list' ? '?view=list' : '');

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
	const me = $derived(viewer?.login ?? null);

	/* ---------- filters ---------- */

	let filter = $state<RepoFilter>({ ...NO_FILTER, assignees: [], labels: [], milestones: [], authors: [], statuses: [] });
	const setFilter = (next: RepoFilter) => (filter = next);
	/** Search text goes to GitHub a moment after typing stops (or on Enter). */
	let searchText = $state('');
	$effect(() => {
		const v = filter.q.trim();
		const t = setTimeout(() => (searchText = v), 350);
		return () => clearTimeout(t);
	});
	const serverFilter = $derived(serverFilterOf(filter, searchText));
	const filtered = $derived(Object.keys(serverFilter).length > 0 || filter.statuses.length > 0);
	const empty = $derived(!filtered && !filter.q);
	const need = $derived(listsFor(filter.statuses));
	function clearFilters() {
		filter = { ...NO_FILTER, assignees: [], labels: [], milestones: [], authors: [], statuses: [] };
		searchText = '';
	}
	function searchNow(e: KeyboardEvent) {
		if (e.key === 'Enter') searchText = filter.q.trim();
	}
	let filtersOpen = $state(false); // phones: the filters fold behind a button

	/** The filters of a list, as the request's query string takes them. */
	const filterParams = (f: typeof serverFilter) => ({
		q: f.q,
		...Object.fromEntries((['assignees', 'labels', 'milestones', 'authors'] as const).filter((k) => f[k]).map((k) => [k, JSON.stringify(f[k])]))
	});
	/** Whether a column loaded more next to this list: its cards start where the list ended, so the list is not read again. */
	const columnsLoaded = (list: readonly unknown[]) => qc.getQueriesData<IssuePages<string>>({ queryKey: [...list, 'column'] }).some(([, d]) => !!d);

	/** One state's issues, a page at a time. While a new filter loads, the cards of the last one stay (same repository only). */
	const listOf = (state: RepoIssueState) =>
		createInfiniteQuery<RepoIssuePage, Error, IssuePages, ReturnType<typeof listKey>, number>(() => ({
			queryKey: listKey(owner, repo, state, serverFilter),
			queryFn: async ({ pageParam, queryKey }) => {
				const [o, r, f] = [owner, repo, serverFilter];
				const read = (p: number) =>
					api('GET /gh/:owner/:repo/issues', {
						params: { owner: o, repo: r },
						query: { state, page: p, ...filterParams(f) }
					});
				let res = await read(pageParam);
				// Cards closed (or reopened) here have left this list on GitHub, so its later issues moved up a place each:
				// the next page would start past them. Reading the page before again picks them up.
				const loaded = qc.getQueryData<IssuePages>(queryKey);
				if (pageParam > 1 && loaded?.pages.length === pageParam - 1) {
					const want = state === 'open' ? 'OPEN' : 'CLOSED';
					const left = loaded.pages.flatMap((p) => p.issues).filter((i) => i.state !== want).length;
					const k = JSON.stringify(queryKey);
					if (left > (leftAt.get(k) ?? 0)) {
						const known = new Set(loaded.pages.flatMap((p) => p.issues.map((i) => i.number)));
						const before = await read(pageParam - 1);
						res = { ...res, issues: [...before.issues.filter((i) => !known.has(i.number)), ...res.issues] };
					}
					leftAt.set(k, left);
				}
				recordOrigins(originsOf(o, r), res);
				// Read from the start again: what the columns loaded began where the old first page ended.
				if (pageParam === 1) void qc.resetQueries({ queryKey: [...queryKey, 'column'] });
				return res;
			},
			initialPageParam: 1,
			getNextPageParam: (last) => last.nextPage ?? undefined,
			staleTime: (query) => (columnsLoaded(query.queryKey) ? Infinity : 60_000),
			enabled: need[state],
			placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === owner.toLowerCase() && prevQuery.queryKey[2] === repo.toLowerCase() ? prev : undefined)
		}));
	const openList = listOf('open');
	const closedList = listOf('closed');

	/** Done cards come from the closed list; To do and In progress from the open one. */
	const listFor = (c: RepoColumn) => (c === 'done' ? closedList : openList);
	const stateFor = (c: RepoColumn): RepoIssueState => (c === 'done' ? 'closed' : 'open');
	/** What a column's Load more reads: that column's issues, from where the loaded cards end. Runs only when asked. */
	const moreOf = (c: RepoColumn) =>
		createInfiniteQuery<RepoIssuePage, Error, IssuePages<string>, ReturnType<typeof columnKey>, string>(() => {
			const shows = bucketsShown(c, filter.statuses);
			const bucket = shows.length === 1 ? shows[0]! : null;
			const [o, r, f] = [owner, repo, serverFilter];
			return {
				queryKey: columnKey(listKey(o, r, stateFor(c), f), c, bucket),
				queryFn: async ({ pageParam }) => {
					const res = await api('GET /gh/:owner/:repo/issues', {
						params: { owner: o, repo: r },
						query: { state: stateFor(c), page: 1, ...(bucket ? { bucket } : {}), before: pageParam, ...filterParams(f) }
					});
					recordOrigins(originsOf(o, r), res);
					return res;
				},
				initialPageParam: listFor(c).data?.pages.at(-1)?.nextBefore ?? '',
				getNextPageParam: (last) => last.nextBefore ?? undefined,
				staleTime: Infinity,
				enabled: false
			};
		});
	const todoMore = moreOf('todo');
	const progressMore = moreOf('inprogress');
	const doneMore = moreOf('done');
	const moreFor = (c: RepoColumn) => (c === 'todo' ? todoMore : c === 'inprogress' ? progressMore : doneMore);
	// A list the Status filter leaves out is not read, and its old cards are not shown.
	const openData = $derived(need.open ? withColumns(openList.data, todoMore.data, progressMore.data) : undefined);
	const closedData = $derived(need.closed ? withColumns(closedList.data, doneMore.data) : undefined);
	const issues = $derived(mergePages(openData, closedData));
	const count = $derived(listCounts(openData, closedData));
	const listsPending = $derived((need.open && openList.isPending) || (need.closed && closedList.isPending));
	const listError = $derived(need.open && !openList.data ? openList.error : need.closed && !closedList.data ? closedList.error : null);
	const searching = $derived(((need.open && openList.isPlaceholderData) || (need.closed && closedList.isPlaceholderData)) && (openList.isFetching || closedList.isFetching));
	const capped = $derived((need.open && openList.data?.pages.at(-1)?.capped) || (need.closed && closedList.data?.pages.at(-1)?.capped));

	const shown = $derived(filterIssues(issues, filter));
	const cols = $derived(columns(shown));
	/** GitHub's full count per column (null where it did not say), for the column headers. */
	const totals = $derived(bucketTotals(openData, closedData, issues, originsOf(owner, repo)));
	const colTotal = (c: RepoColumn) => {
		const t = columnTotal(c, totals, filter.statuses);
		return t != null && t > cols[c].length ? t : null;
	};
	/** "13 of 1,698" when GitHub has more than the loaded cards, else the number of cards. */
	const colCount = (c: RepoColumn) => `${fmt(cols[c].length)}${colTotal(c) != null ? ` of ${fmt(colTotal(c)!)}` : ''}`;
	/** For screen readers and the column's name: "13 issues of 1,698". */
	const colAria = (c: RepoColumn) => `${cols[c].length} issues${colTotal(c) != null ? ` of ${fmt(colTotal(c)!)}` : ''}`;
	const counts = $derived(facetCounts(issues));
	const people = $derived(rankPeople(issues));
	const authors = $derived(rankAuthors(issues));
	/** The avatars beside the search box: the chosen people, then the most assigned, six in all. */
	const faces = $derived.by(() => {
		const chosen = filter.assignees.filter((l) => l !== '-').map((login) => people.find((u) => u.login === login) ?? { login });
		return [...chosen, ...people.filter((u) => !filter.assignees.includes(u.login))].slice(0, Math.max(6, chosen.length));
	});
	const labelOptions = $derived.by(() => {
		const m = new Map<string, string>();
		for (const l of b?.labels ?? []) m.set(l.name, l.color);
		for (const i of issues) for (const l of i.labels) if (!m.get(l.name)) m.set(l.name, l.color);
		return [...m].map(([name, color]) => ({ name, color })).sort((x, y) => x.name.localeCompare(y.name));
	});
	const milestoneOptions = $derived([...new Set([...(b?.milestones ?? []), ...issues.map((i) => i.milestone).filter((m): m is string => !!m)])]);
	const summary = $derived(openN == null ? undefined : issues.find((i) => i.number === openN));

	const fmt = (n: number) => n.toLocaleString('en-US');
	const part = (c: ListCount, word: string) => (c.total == null ? `${fmt(c.loaded)} ${word}` : `${fmt(c.loaded)} of ${fmt(c.total)} ${word}`);
	const countText = $derived.by(() => {
		if (searching) return 'Searching GitHub…';
		const parts = [need.open ? part(count.open, 'open') : '', need.closed ? part(count.closed, 'closed') : ''].filter(Boolean);
		return `Showing ${parts.join(' and ')} issues${filtered ? ' that match' : ''}`;
	});

	/** A column can load more: GitHub counts more than its cards (or did not say) and its own pages go on. */
	function hasMore(c: RepoColumn): boolean {
		const list = listFor(c);
		if (!need[stateFor(c)] || list.isPlaceholderData || !bucketsShown(c, filter.statuses).length) return false;
		if (columnTotal(c, totals, filter.statuses) != null && colTotal(c) == null) return false;
		const more = moreFor(c);
		return more.data ? more.hasNextPage : list.data?.pages.at(-1)?.nextBefore != null;
	}
	async function loadMore(c: RepoColumn) {
		const r = await moreFor(c).fetchNextPage();
		if (r.isError) toastError(r.error, `More ${colName(c)} issues did not load`);
	}
	const colName = (c: RepoColumn) => REPO_COLUMNS.find((x) => x.id === c)!.name;
	/** An empty column that GitHub counts issues in (all older than the first page) loads them without being asked. */
	$effect(() => {
		if (tab !== 'board' || listsPending || searching) return;
		for (const { id } of REPO_COLUMNS) {
			const more = moreFor(id);
			if (!cols[id].length && colTotal(id) != null && !more.data && !more.isFetching && !more.isError && hasMore(id)) void loadMore(id);
		}
	});

	/* The List tab shows both columns of the open issues together, so it loads the lists themselves. */
	const listMore = (s: RepoIssueState) => {
		const c = count[s];
		return need[s] && (s === 'open' ? openList : closedList).hasNextPage && (c.total == null || c.loaded < c.total);
	};
	async function loadMoreRows(s: RepoIssueState) {
		const r = await (s === 'open' ? openList : closedList).fetchNextPage();
		if (r.isError) toastError(r.error, `More ${s} issues did not load`);
	}

	/* ---------- view: grouping, column size, card fields (this browser) ---------- */

	let view = $state<RepoView>(loadRepoView());
	function setView(p: Partial<RepoView>) {
		view = { ...view, ...p };
		saveRepoView(view);
	}
	const lanes = $derived(repoLanes(shown, view.lanes));
	const laneName = (m: RepoLaneMode) => LANE_MODES.find((x) => x.id === m)!.name;
	const shutLanes = new SvelteSet<string>();
	const toggleLane = (id: string) => (shutLanes.has(id) ? shutLanes.delete(id) : shutLanes.add(id));
	function setAllLanes(shut: boolean) {
		shutLanes.clear();
		if (shut) for (const l of lanes) shutLanes.add(l.id);
	}
	const shutCols = new SvelteSet<RepoColumn>();
	const toggleCol = (c: RepoColumn) => (shutCols.has(c) ? shutCols.delete(c) : shutCols.add(c));
	const colClass = $derived(view.columnSize === 'flex' ? 'min-w-48 flex-1 basis-0' : 'w-column');
	let scroller: HTMLDivElement | undefined = $state();

	/* Full screen: the board covers the app chrome; the browser's full screen too when it allows it. */
	let full = $state(false);
	let native = false;
	async function setFull(on: boolean) {
		full = on;
		try {
			if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) {
				await document.documentElement.requestFullscreen();
				native = true;
			} else if (!on && document.fullscreenElement) {
				native = false;
				await document.exitFullscreen();
			}
		} catch {
			native = false; // not allowed here: the board still covers the page
		}
	}
	function onFullChange() {
		if (!document.fullscreenElement && native) {
			native = false;
			full = false;
		}
	}

	/* ---------- opening issues ---------- */

	function openIssue(n: number, e?: MouseEvent) {
		if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)) return;
		e?.preventDefault();
		goto(`${base}/issues/${n}${keep}`, { reset: false });
	}
	function closeIssue() {
		const n = openN;
		goto(`${base}${keep}`, { reset: false }).then(() => document.querySelector<HTMLElement>(`[data-issue="${n}"]`)?.focus());
	}
	const tabHref = (t: 'board' | 'list') => `${base}${openN != null ? `/issues/${openN}` : ''}${t === 'list' ? '?view=list' : ''}`;

	/* ---------- changes ---------- */

	function signInPrompt(what: string) {
		toast(`Sign in with GitHub to ${what}. Changes go straight to the issues on GitHub.`, 'info', { label: 'Sign in', run: () => (location.href = repoSignIn(page.url.pathname)) });
	}

	/** Apply a change at once, send it to GitHub, and put it back if GitHub refuses. */
	async function write(i: RepoIssue, w: RepoIssueWrite, to: RepoColumn | null) {
		const who = ui.me?.user;
		if (!who) return signInPrompt('change issues');
		const before = snapshotLists(qc, owner, repo);
		const swap = (next: RepoIssue) => patchIssues(qc, owner, repo, (x) => (x.number === i.number ? next : x));
		swap(applyRepoWrite(i, w, who));
		try {
			const saved = await api('PATCH /gh/:owner/:repo/issues/:n', { params: { owner, repo, n: i.number }, body: w });
			swap(saved);
			qc.setQueryData<RepoIssueDetail>(issueKey(owner, repo, i.number), (old) => (old ? { ...old, ...saved } : old));
			toast(to ? repoMoveText(i, w, to) : `#${i.number} ${w.assignees?.includes(who.login) ? 'assigned to you' : 'updated'}.`, 'success');
		} catch (e) {
			restoreLists(qc, before);
			toastError(e, `#${i.number} was not changed`);
		}
	}

	/** A new issue first in the unfiltered open list (one more in its total), and in the list on screen. */
	function addCreated(i: RepoIssue) {
		const prepend = (d: IssuePages | undefined) => (d ? { ...d, pages: d.pages.map((p, k) => (k ? p : { ...p, issues: [i, ...p.issues], total: p.total == null ? null : p.total + 1 })) } : d);
		qc.setQueryData<IssuePages>(listKey(owner, repo, 'open', {}), prepend);
		if (Object.keys(serverFilter).length) qc.setQueryData<IssuePages>(listKey(owner, repo, 'open', serverFilter), prepend);
	}

	/* ---------- drag and drop ---------- */

	let dragN = $state<number | null>(null);
	let overCol = $state<string | null>(null);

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
		dragEnd();
		if (!i || !me) return;
		const w = repoMove(i, to, me);
		if (w) void write(i, w, to);
	}
	/** Drop target props for a column (or a lane's cell): `key` tells cells apart for the highlight. */
	const dropZone = (to: RepoColumn, key: string) => ({
		ondragover: (e: DragEvent) => {
			if (dragN == null) return;
			e.preventDefault();
			overCol = key;
		},
		ondragleave: (e: DragEvent) => {
			if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) overCol = null;
		},
		ondrop: (e: DragEvent) => {
			e.preventDefault();
			drop(to);
		}
	});

	/* ---------- new issues: the dialog (header) and Create at the bottom of To do ---------- */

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
			addCreated(i);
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
	let composing = $state(false);
	let inlineTitle = $state('');
	async function createInline(e?: SubmitEvent) {
		e?.preventDefault();
		const title = inlineTitle.replace(/\s+/g, ' ').trim();
		if (!title || creating) return;
		creating = true;
		try {
			const i = await api('POST /gh/:owner/:repo/issues', { params: { owner, repo }, body: { title: title.slice(0, 256) } });
			addCreated(i);
			inlineTitle = '';
			toast(`Opened #${i.number} on GitHub.`, 'success');
		} catch (err) {
			toastError(err, 'The issue was not opened');
		} finally {
			creating = false;
		}
	}
	function onComposerKey(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void createInline();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			composing = false;
		}
	}

	function onKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || isTyping(e) || document.querySelector('[role="dialog"]')) return;
		if (openN != null) {
			e.preventDefault();
			closeIssue();
		} else if (full) {
			e.preventDefault();
			void setFull(false);
		}
	}

	const emptyText: Record<RepoColumn, string> = { todo: 'Nothing waiting.', inprogress: 'Nobody is on anything.', done: 'Nothing closed lately.' };
	const title = $derived(summary ? `#${summary.number} ${summary.title} · ${fullName}` : `${fullName} · boardapp`);
	const statusOf = (i: RepoIssue) => {
		const bk = bucketOf(i);
		return { id: bk, name: BUCKETS.find((x) => x.id === bk)!.name, color: '', category: bk === 'todo' ? ('todo' as const) : bk === 'inprogress' ? ('inprogress' as const) : ('done' as const) };
	};
	const rows = $derived([...shown].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)));
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window onkeydown={onKey} />
<svelte:document onfullscreenchange={onFullChange} />

{#snippet card(i: RepoIssue)}
	<RepoCard
		issue={i}
		href={`${base}/issues/${i.number}`}
		selected={openN === i.number}
		dragging={dragN === i.number}
		hide={view.hide}
		onopen={(e) => openIssue(i.number, e)}
		ondragstart={(e) => dragStart(i, e)}
		ondragend={dragEnd}
	/>
{/snippet}

{#snippet access(label: string, text: string)}
	<span class="flex items-center gap-1 rounded-pill border border-line px-2 py-0.5 text-xs text-muted" title={text} data-testid="repo-access">
		<Eye size={12} aria-hidden="true" />{label}<span class="sr-only">: {text}</span>
	</span>
{/snippet}

{#snippet more(c: RepoColumn)}
	{#if hasMore(c)}
		<button class="btn btn-subtle btn-sm w-full" aria-label={`Load more, ${colName(c)}`} onclick={() => loadMore(c)} disabled={moreFor(c).isFetching}>
			{moreFor(c).isFetching ? 'Loading…' : 'Load more'}
		</button>
	{/if}
{/snippet}

{#snippet moreRow()}
	<div class="flex gap-2 pt-2">
		{#if listMore('open')}<button class="btn btn-subtle btn-sm" onclick={() => loadMoreRows('open')} disabled={openList.isFetchingNextPage}>{openList.isFetchingNextPage ? 'Loading…' : 'Load more open issues'}</button>{/if}
		{#if listMore('closed')}<button class="btn btn-subtle btn-sm" onclick={() => loadMoreRows('closed')} disabled={closedList.isFetchingNextPage}>{closedList.isFetchingNextPage ? 'Loading…' : 'Load more closed issues'}</button>{/if}
	</div>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-1">
	{#if viewer?.signedIn && b}
		<RepoSidebar owner={b.repo.owner} name={b.repo.name} avatarUrl={b.repo.ownerAvatarUrl} isPrivate={b.repo.private} />
	{/if}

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
			<!-- The repository's header, like a space's: name, copy link, Open on GitHub, actions, then the tabs. -->
			<header class="border-b border-line px-4 pt-3 max-sm:px-2">
				<div class="flex items-center gap-2">
					<Avatar user={{ login: b.repo.owner, avatarUrl: b.repo.ownerAvatarUrl }} size={24} />
					<span class="min-w-0 truncate font-semibold" data-testid="repo-title" title={b.repo.fullName}><span class="font-normal text-muted">{b.repo.owner}&nbsp;/&nbsp;</span>{b.repo.name}</span>
					{#if b.repo.private}<span class="flex shrink-0 items-center gap-1 rounded-pill border border-line px-2 py-0.5 text-xs text-muted"><Lock size={12} /> Private</span>{/if}
					<button class="icon-btn size-8 shrink-0" aria-label="Copy board link" title="Copy board link" onclick={() => copyText(`${location.origin}${base}`, 'Board link copied')}><Copy size={16} /></button>
					<a class="btn btn-subtle h-8 shrink-0 px-2" href={b.repo.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /><span class="max-sm:hidden">Open on GitHub</span></a>
					<Menu label="Repository actions" triggerClass="icon-btn size-8 shrink-0" width="w-60">
						{#snippet trigger()}<Ellipsis size={16} />{/snippet}
						{#snippet children(close)}
							<a role="menuitem" class="menu-item" href={`${b.repo.url}/issues`} target="_blank" rel="noopener noreferrer" onclick={close}><ExternalLink size={16} class="text-muted" aria-hidden="true" />Issues on GitHub</a>
							<button role="menuitem" class="menu-item" onclick={() => (close(), copyText(`${location.origin}${base}`, 'Board link copied'))}><Copy size={16} class="text-muted" aria-hidden="true" />Copy board link</button>
							{#if viewer?.space}
								<a role="menuitem" class="menu-item" href={`/s/${viewer.space.key}/board`} onclick={close}><Columns3 size={16} class="text-muted" aria-hidden="true" />Open the {viewer.space.key} space</a>
							{:else if movable}
								<a role="menuitem" class="menu-item" href="/spaces/new" onclick={close}><Plus size={16} class="text-muted" aria-hidden="true" />Make it a space</a>
							{/if}
							{#if !viewer?.signedIn}
								<a role="menuitem" class="menu-item" href={repoSignIn(page.url.pathname)} data-sveltekit-reload onclick={close}><LogIn size={16} class="text-muted" aria-hidden="true" />Sign in with GitHub</a>
							{/if}
						{/snippet}
					</Menu>
				</div>
				<nav aria-label="Repository" class="-mb-px overflow-x-auto" use:tabInk>
					<ul class="flex gap-1 whitespace-nowrap">
						{#each [{ id: 'board', label: 'Board', I: Columns3 }, { id: 'list', label: 'List', I: Table2 }] as const as t (t.id)}
							<li>
								<a href={tabHref(t.id)} aria-current={tab === t.id ? 'page' : undefined} class="flex items-center gap-1.5 border-b-2 px-2 py-2 text-sm {tab === t.id ? 'border-accent font-semibold text-link' : 'border-transparent text-muted hover:text-fg'}">
									<t.I size={14} />{t.label}
								</a>
							</li>
						{/each}
					</ul>
				</nav>
			</header>

			<div class="flex min-h-0 flex-1 flex-col px-4 pt-3 max-sm:px-2 {full ? 'board-full' : ''}" data-testid="repo-root">
				<div class="flex flex-wrap items-start justify-between gap-2">
					<div class="min-w-0">
						<nav class="text-sm text-muted" aria-label="Breadcrumb">
							<a href={`https://github.com/${b.repo.owner}`} target="_blank" rel="noopener noreferrer" class="hover:underline">{b.repo.owner}</a> / <span>{b.repo.name}</span>
						</nav>
						<h1 class="truncate text-xl" title={b.repo.description ?? undefined}>{b.repo.name} {tab === 'list' ? 'issues' : 'board'}</h1>
					</div>
					<!-- What the viewer may do sits here, small, instead of a strip across the page: the board starts where a space's does. -->
					<div class="flex flex-wrap items-center gap-2">
						{#if !viewer?.signedIn}
							{@render access('Read only', 'You are viewing this board read-only. Sign in with GitHub to move cards, comment and open issues.')}
							<a class="btn btn-secondary" href={repoSignIn(page.url.pathname)} data-sveltekit-reload><LogIn size={16} /> Sign in</a>
						{:else if viewer.space}
							<a class="btn btn-subtle" href={`/s/${viewer.space.key}/board`} title={`This repository is in the ${viewer.space.key} space, with sprints, custom fields and reports.`}><Columns3 size={16} /> Open the {viewer.space.key} space</a>
						{:else if !movable}
							{@render access('Read access', 'You can comment and open issues. Moving cards needs write access to this repository.')}
						{/if}
						<button class="icon-btn size-8" aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen (Esc)' : 'Full screen'} aria-pressed={full} onclick={() => setFull(!full)}>
							{#if full}<Minimize2 size={16} />{:else}<Maximize2 size={16} />{/if}
						</button>
						{#if b.repo.hasIssues}
							{#if viewer?.signedIn}
								<button class="btn btn-primary" onclick={() => (createOpen = true)}><Plus size={16} /> New issue</button>
							{:else}
								<a class="btn btn-primary" href={repoSignIn(page.url.pathname)} data-sveltekit-reload><Plus size={16} /> New issue</a>
							{/if}
						{/if}
					</div>
				</div>

				{#if !b.repo.hasIssues}
					<div class="m-auto max-w-md p-6 text-center">
						<h2 class="text-lg font-semibold">Issues are turned off for this repository</h2>
						<p class="mt-2 text-muted">Its owner can turn them on in the repository's settings on GitHub.</p>
					</div>
				{:else}
					<!-- The filter bar, as on a space board: search, people, Filter, Group, View, Clear. -->
					<div class="flex flex-wrap items-center gap-2 pt-4 pb-3 max-sm:pt-3 max-sm:pb-2">
						<div class="relative w-52 max-sm:w-full" role="search">
							<Search size={14} class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
							<input
								class="input h-7 pl-7 text-sm {filter.q ? 'pr-7' : ''}"
								placeholder="Search this board"
								aria-label="Search this board"
								title="Searches every issue of the repository on GitHub. #12 finds issue 12."
								bind:value={filter.q}
								onkeydown={searchNow}
							/>
							{#if filter.q}
								<button type="button" class="absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded-xs text-muted hover:bg-hover hover:text-fg" aria-label="Clear search text" onclick={() => ((filter.q = ''), (searchText = ''))}><X size={12} /></button>
							{/if}
						</div>

						<button class="btn btn-sm sm:hidden {filterCount(filter) ? 'bg-selected text-link' : 'btn-secondary'}" aria-expanded={filtersOpen} onclick={() => (filtersOpen = !filtersOpen)}>
							<ListFilter size={14} /> Filters{filterCount(filter) ? ` (${filterCount(filter)})` : ''}
						</button>
						<div class="flex flex-wrap items-center gap-2 max-sm:w-full {filtersOpen ? '' : 'max-sm:hidden'}">
							<div class="flex items-center -space-x-1 hover:space-x-0.5" role="group" aria-label="Filter by assignee">
								{#each faces as u (u.login)}
									{@const on = filter.assignees.includes(u.login)}
									<button class="rounded-pill transition-transform motion-fast hover:-translate-y-0.5" aria-pressed={on} aria-label={u.name ?? u.login} title={u.name ?? u.login} onclick={() => setFilter({ ...filter, assignees: toggleIn(filter.assignees, u.login) })}>
										<Avatar user={u} size={26} ring={on} />
									</button>
								{/each}
								<button class="rounded-pill transition-transform motion-fast hover:-translate-y-0.5" aria-pressed={filter.assignees.includes('-')} aria-label="Unassigned" title="Unassigned" onclick={() => setFilter({ ...filter, assignees: toggleIn(filter.assignees, '-') })}>
									<Avatar user={null} size={26} ring={filter.assignees.includes('-')} />
								</button>
							</div>

							<RepoFilterPopover f={filter} set={setFilter} {people} {authors} labels={labelOptions} milestones={milestoneOptions} {counts} {me} />

							{#if tab === 'board'}
								<Menu label="Group" triggerClass="btn btn-sm {view.lanes !== 'none' ? 'bg-selected text-link' : 'btn-subtle'}" width="w-52">
									{#snippet trigger()}<Rows3 size={14} /> Group{view.lanes !== 'none' ? `: ${laneName(view.lanes)}` : ''}{/snippet}
									{#snippet children(close)}
										{#each LANE_MODES as m (m.id)}
											<button role="menuitemradio" aria-checked={view.lanes === m.id} class="menu-item w-full {view.lanes === m.id ? 'text-link' : ''}" onclick={() => (close(), setView({ lanes: m.id }), shutLanes.clear())}>
												<span class="w-4">{#if view.lanes === m.id}<Check size={14} />{/if}</span>{m.name}
											</button>
										{/each}
									{/snippet}
								</Menu>
								{#if view.lanes !== 'none'}
									<button class="btn btn-subtle btn-sm" onclick={() => setAllLanes(shutLanes.size < lanes.length)}>{shutLanes.size < lanes.length ? 'Collapse all' : 'Expand all'}</button>
								{/if}
								<Menu label="View settings" triggerClass="btn btn-subtle btn-sm" width="w-64" align="right">
									{#snippet trigger()}<SlidersHorizontal size={14} /> View{/snippet}
									{#snippet children()}
										<div class="flex flex-col gap-2 px-3 py-2 text-sm">
											<fieldset>
												<legend class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Column size</legend>
												<label class="flex items-center gap-2"><input type="radio" name="col-size" checked={view.columnSize === 'fixed'} onchange={() => setView({ columnSize: 'fixed' })} /> Fixed width</label>
												<label class="flex items-center gap-2"><input type="radio" name="col-size" checked={view.columnSize === 'flex'} onchange={() => setView({ columnSize: 'flex' })} /> Fill the board width</label>
											</fieldset>
											<fieldset>
												<legend class="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Fields on cards</legend>
												{#each REPO_CARD_FIELDS as fl (fl.id)}
													<label class="flex items-center gap-2"><input type="checkbox" checked={!view.hide.includes(fl.id)} onchange={(e) => setView({ hide: e.currentTarget.checked ? view.hide.filter((x) => x !== fl.id) : [...view.hide, fl.id] })} /> {fl.name}</label>
												{/each}
											</fieldset>
										</div>
									{/snippet}
								</Menu>
							{/if}
						</div>

						{#if !empty}<button class="btn btn-sm btn-subtle" onclick={clearFilters}><X size={14} /> Clear filters</button>{/if}
						<span class="ml-auto text-xs text-muted" aria-live="polite" data-testid="repo-count">
							{#if !listsPending}{countText}{#if capped && !searching}. GitHub's search shows the first {fmt(REPO_SEARCH_MAX)}: add words to narrow it.{/if}{/if}
						</span>
					</div>

					{#if listsPending}
						<div class="flex min-h-0 flex-1 gap-2 overflow-x-auto pb-3" aria-busy="true">
							{#each REPO_COLUMNS as c (c.id)}<div class="w-column flex flex-col gap-2 rounded-md bg-sunken p-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-16 bg-hover"></div>{/each}</div>{/each}
						</div>
					{:else if listError}
						<div class="rounded-md border border-line p-6">
							<p class="mb-3">The issues did not load. {errorText(listError)}</p>
							<button class="btn btn-secondary" onclick={() => (openList.refetch(), closedList.refetch())}>Try again</button>
						</div>
					{:else if tab === 'list'}
						<!-- List: the same issues and filters as a table, newest update first. -->
						<div class="min-h-0 flex-1 overflow-auto pb-3 transition-opacity {searching ? 'opacity-60' : ''}" data-testid="repo-list">
							<table class="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
								<thead class="sticky top-0 z-10 bg-canvas text-left text-xs text-muted">
									<tr>
										{#each ['Key', 'Summary', 'Status', 'Assignee', 'Labels', 'Milestone', 'Updated'] as h (h)}<th class="border-b border-line px-2 py-2 font-semibold whitespace-nowrap">{h}</th>{/each}
									</tr>
								</thead>
								<tbody>
									{#each rows as i (i.number)}
										<tr class="cursor-pointer {openN === i.number ? 'bg-selected' : 'hover:bg-hover'}" onclick={(e) => openIssue(i.number, e)}>
											<td class="border-b border-line px-2 py-1.5"><ItemKey itemKey={`#${i.number}`} done={i.state === 'CLOSED'} /></td>
											<td class="max-w-md border-b border-line px-2 py-1.5">
												<a class="line-clamp-1 hover:underline" href={`${base}/issues/${i.number}${keep}`} data-issue={i.number} onclick={(e) => (e.stopPropagation(), openIssue(i.number, e))}>{i.title}</a>
											</td>
											<td class="border-b border-line px-2 py-1.5">{#if closedBadge(i)}<span class="rounded-xs bg-btn-secondary px-1.5 text-xs whitespace-nowrap text-muted">{closedBadge(i)}</span>{:else}<StatusLozenge status={statusOf(i)} />{/if}</td>
											<td class="border-b border-line px-2 py-1.5">
												{#if i.assignees.length}<span class="flex items-center gap-1.5"><Avatar user={i.assignees[0]} size={20} /><span class="truncate">{i.assignees[0]!.login}</span>{#if i.assignees.length > 1}<span class="text-xs text-muted">+{i.assignees.length - 1}</span>{/if}</span>{:else}<span class="text-muted">Unassigned</span>{/if}
											</td>
											<td class="border-b border-line px-2 py-1.5"><span class="flex gap-1">{#each i.labels.slice(0, 2) as l (l.name)}<LabelChip label={l} />{/each}{#if i.labels.length > 2}<span class="text-xs text-muted">+{i.labels.length - 2}</span>{/if}</span></td>
											<td class="border-b border-line px-2 py-1.5 whitespace-nowrap text-muted">{i.milestone ?? ''}</td>
											<td class="border-b border-line px-2 py-1.5 whitespace-nowrap text-muted"><span class="flex items-center gap-2">{shortDate(i.updatedAt)}{#if i.comments}<span class="flex items-center gap-0.5 text-xs"><MessageSquare size={12} />{i.comments}</span>{/if}</span></td>
										</tr>
									{:else}
										<tr><td colspan="7" class="px-2 py-6 text-center text-muted">{filtered ? 'No issues match.' : 'No issues yet.'}</td></tr>
									{/each}
								</tbody>
							</table>
							{@render moreRow()}
						</div>
					{:else if view.lanes !== 'none'}
						<!-- Swimlanes: one row of columns per lane; dropping a card in any lane moves it to that column. -->
						<div class="relative min-h-0 flex-1 overflow-auto pb-3 transition-opacity {searching ? 'opacity-60' : ''}" data-testid="repo-board">
							<div class="inline-flex min-w-full flex-col gap-1">
								<div class="z-sticky sticky top-0 flex gap-2 bg-canvas pb-1">
									{#each REPO_COLUMNS as c (c.id)}
										<div class="{colClass} flex h-9 shrink-0 items-center gap-2 rounded-md bg-sunken px-3 text-muted">
											<h2 class="truncate text-xs font-semibold tracking-wide uppercase">{c.name}<span class="sr-only">, {colAria(c.id)}</span></h2>
											<span class="text-xs whitespace-nowrap tabular-nums" aria-hidden="true" data-col-count>{colCount(c.id)}</span>
										</div>
									{/each}
								</div>
								{#each lanes as lane, li (lane.id)}
									{@const shut = shutLanes.has(lane.id)}
									{@const lc = columns(lane.items)}
									<section aria-labelledby={`lane-${li}`} class="border-b border-line pb-2" data-lane={lane.name}>
										<h3 id={`lane-${li}`} class="sticky left-0 inline-flex max-w-[calc(100vw-48px)]">
											<button class="flex h-9 items-center gap-2 rounded-sm px-1 text-sm font-semibold hover:bg-hover" aria-expanded={!shut} onclick={() => toggleLane(lane.id)}>
												<ChevronRight size={16} class="chev" />
												{#if lane.user !== undefined}<Avatar user={lane.user} size={20} />{/if}
												{#if lane.color !== undefined}<span class="size-2.5 rounded-full" style:background-color={`#${lane.color || '8590a2'}`} aria-hidden="true"></span>{/if}
												<span class="truncate">{lane.name}</span>
												<span class="text-xs font-normal text-muted">{lane.items.length} {lane.items.length === 1 ? 'issue' : 'issues'}</span>
											</button>
										</h3>
										{#if !shut}
											<div class="flex gap-2" transition:fold>
												{#each REPO_COLUMNS as c (c.id)}
													{@const key = `${lane.id}:${c.id}`}
													<ul class="{colClass} flex min-h-16 shrink-0 flex-col gap-1.5 rounded-md bg-sunken p-2 {overCol === key && dragN != null ? 'col-hover' : ''}" aria-label={`${lane.name}, ${c.name}`} {...dropZone(c.id, key)}>
														{#each lc[c.id] as i (i.number)}<li>{@render card(i)}</li>{/each}
													</ul>
												{/each}
											</div>
										{/if}
									</section>
								{:else}
									<p class="p-6 text-muted">No issues match the filters.</p>
								{/each}
								{#if REPO_COLUMNS.some((c) => hasMore(c.id))}
									<div class="flex gap-2 pt-2">
										{#each REPO_COLUMNS as c (c.id)}<div class="{colClass} shrink-0">{@render more(c.id)}</div>{/each}
									</div>
								{/if}
							</div>
						</div>
					{:else}
						<div bind:this={scroller} class="relative flex min-h-0 flex-1 gap-2 overflow-x-auto pb-3 transition-opacity {searching ? 'opacity-60' : ''}" data-testid="repo-board">
							{#each REPO_COLUMNS as c (c.id)}
								{#if shutCols.has(c.id)}
									<section class="flex w-10 shrink-0 flex-col items-center gap-2 rounded-md bg-sunken py-2" aria-label={`${c.name}, collapsed, ${colAria(c.id)}`} data-col={c.id} transition:fold={{ axis: 'x', duration: MOTION_MS.slow }}>
										<button class="icon-btn size-7" aria-label={`Expand ${c.name}`} aria-expanded="false" onclick={() => toggleCol(c.id)}><ChevronRight size={16} /></button>
										<span class="text-xs tabular-nums text-muted">{cols[c.id].length}</span>
										<span class="text-xs font-semibold tracking-wide text-muted uppercase [writing-mode:vertical-rl]">{c.name}</span>
									</section>
								{:else}
									<section
										class="group/col {colClass} relative flex min-h-0 flex-col rounded-md bg-sunken {overCol === c.id && dragN != null ? 'col-hover' : ''}"
										aria-label={`${c.name}, ${colAria(c.id)}`}
										data-col={c.id}
										transition:fold={{ axis: 'x', duration: MOTION_MS.slow }}
										{...dropZone(c.id, c.id)}
									>
										<header class="flex h-10 shrink-0 items-center gap-2 rounded-t-md px-3 text-muted">
											<button class="col-act icon-btn -ml-2 size-6" aria-label={`Collapse ${c.name}`} title="Collapse column" aria-expanded="true" onclick={() => toggleCol(c.id)}><ChevronDown size={14} /></button>
											<h2 class="min-w-0 truncate text-xs font-semibold tracking-wide uppercase">{c.name}</h2>
											<span class="text-xs whitespace-nowrap tabular-nums" aria-hidden="true" data-col-count>{colCount(c.id)}</span>
										</header>
										<ul class="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-2">
											{#each cols[c.id] as i (i.number)}
												<li>{@render card(i)}</li>
											{:else}
												{#if hasMore(c.id)}
													<li class="px-1 py-2 text-sm text-muted">{moreFor(c.id).isFetching ? 'Loading older issues…' : 'The issues here are older than the ones loaded.'}</li>
												{:else if movable && !filtered}
													<li class="flex h-12 items-center justify-center rounded-sm border border-dashed border-line text-sm text-muted {dragN != null ? 'invisible' : ''}">Drop work here</li>
												{:else}
													<li class="px-1 py-2 text-sm text-muted">{filtered ? 'No issues match.' : emptyText[c.id]}</li>
												{/if}
											{/each}
											{#if hasMore(c.id)}<li class="pt-1">{@render more(c.id)}</li>{/if}
										</ul>
										{#if c.id === 'todo' && viewer?.signedIn}
											<div class="px-2 pb-2">
												{#if composing}
													<form class="flex flex-col gap-1.5" onsubmit={createInline} in:fadeQuick>
														<!-- svelte-ignore a11y_autofocus -->
														<textarea class="input min-h-16 resize-none text-sm" placeholder="What needs to be done?" aria-label="New issue title" maxlength="256" bind:value={inlineTitle} onkeydown={onComposerKey} autofocus></textarea>
														<span class="flex items-center gap-1">
															<span class="flex-1 text-xs text-muted">Enter opens it on GitHub</span>
															<button type="button" class="btn btn-subtle btn-sm" onclick={() => (composing = false)}>Cancel</button>
															<button type="submit" class="btn btn-primary btn-sm" disabled={!inlineTitle.trim() || creating}>{creating ? 'Opening…' : 'Create'}</button>
														</span>
													</form>
												{:else}
													<button class="btn btn-subtle btn-sm w-full justify-start text-muted" onclick={() => (composing = true)}><Plus size={14} /> Create</button>
												{/if}
											</div>
										{/if}
									</section>
								{/if}
							{/each}
						</div>
						<div class="flex justify-end pb-2">
							<BoardMinimap {scroller} columns={REPO_COLUMNS.map((c) => ({ name: c.name, count: cols[c.id].length }))} />
						</div>
					{/if}
				{/if}
			</div>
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

<style>
	.board-full {
		position: fixed;
		inset: 0;
		z-index: calc(var(--ba-z-topbar) + 1);
		background: var(--ba-bg);
		padding: 12px 16px;
	}
</style>
