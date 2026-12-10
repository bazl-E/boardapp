<!--
	One issue of a repository board, beside the board (full screen on phones). The board's copy of the issue shows at
	once and follows moves; the issue's text and comments load from GitHub. Signed out it reads; signed in anyone can
	comment, and people with write access move it (Column) and assign themselves.
-->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { api, ApiRequestError } from '#lib/api.js';
	import { sanitize } from '#lib/item/sanitize.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { errorText, toastError } from '#lib/toast.svelte.js';
	import {
		REPO_COLUMNS,
		closedNotPlanned,
		repoColumn,
		repoMove,
		type RepoBoard,
		type RepoColumn,
		type RepoIssue,
		type RepoIssueDetail,
		type RepoIssueWrite,
		type RepoViewer
	} from '@boardapp/shared/repoBoard';
	import { boardKey, canMove, issueKey, repoSignIn, shortDate } from './board';
	import { CircleCheck, CircleDot, CircleSlash, ExternalLink, GitPullRequest, LogIn, X } from '@lucide/svelte';

	let {
		owner,
		repo,
		n,
		summary,
		viewer,
		onclose,
		onwrite
	}: {
		owner: string;
		repo: string;
		n: number;
		/** The board's copy of the issue (absent for an issue the board does not show). */
		summary: RepoIssue | undefined;
		viewer: RepoViewer;
		onclose: () => void;
		onwrite: (i: RepoIssue, w: RepoIssueWrite, to: RepoColumn | null) => Promise<void>;
	} = $props();

	const qc = useQueryClient();
	const detail = createQuery(() => ({
		queryKey: issueKey(owner, repo, n),
		queryFn: () => api('GET /gh/:owner/:repo/issues/:n', { params: { owner, repo, n } })
	}));
	const d = $derived(detail.data);
	const issue = $derived<RepoIssue | undefined>(summary ?? d);
	const movable = $derived(canMove(viewer.permission) && !d?.isPullRequest);
	const col = $derived(issue ? repoColumn(issue) : null);
	const me = $derived(viewer.login);
	const mine = $derived(!!issue && !!me && issue.assignees.some((a) => a.login === me));

	let heading: HTMLHeadingElement | undefined = $state();
	$effect(() => {
		void n;
		if (heading) heading.focus({ preventScroll: true });
	});

	function moveTo(to: RepoColumn) {
		if (!issue || !me) return;
		const w = repoMove(issue, to, me);
		if (w) void onwrite(issue, w, to);
	}
	function toggleMe() {
		if (!issue || !me) return;
		const logins = issue.assignees.map((a) => a.login);
		void onwrite(issue, { assignees: mine ? logins.filter((l) => l !== me) : [...logins, me].slice(0, 10) }, null);
	}

	let comment = $state('');
	let sending = $state(false);
	async function send(e: SubmitEvent) {
		e.preventDefault();
		const body = comment.trim();
		if (!body || sending) return;
		sending = true;
		try {
			const c = await api('POST /gh/:owner/:repo/issues/:n/comments', { params: { owner, repo, n }, body: { body } });
			qc.setQueryData<RepoIssueDetail>(issueKey(owner, repo, n), (old) => (old ? { ...old, comments: old.comments + 1, commentList: [...old.commentList, c] } : old));
			// The card's comment count too.
			qc.setQueryData<RepoBoard>(boardKey(owner, repo), (old) => (old ? { ...old, issues: old.issues.map((i) => (i.number === n ? { ...i, comments: i.comments + 1 } : i)) } : old));
			comment = '';
		} catch (err) {
			toastError(err, 'Comment not sent');
		} finally {
			sending = false;
		}
	}
	function onCommentKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
	}

	const ghUrl = $derived(issue?.url ?? `https://github.com/${owner}/${repo}/issues/${n}`);
</script>

<aside
	class="flex min-h-0 flex-col border-line bg-canvas max-md:fixed max-md:inset-0 max-md:z-panel md:w-[min(560px,46vw)] md:shrink-0 md:border-l"
	aria-labelledby="repo-issue-title"
	data-testid="repo-issue-panel"
>
	<div class="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
		<span class="font-mono text-sm text-muted tabular-nums">#{n}</span>
		{#if d?.isPullRequest}<span class="flex items-center gap-1 rounded-xs bg-btn-secondary px-1.5 text-xs"><GitPullRequest size={12} /> Pull request</span>{/if}
		<span class="flex-1"></span>
		<a class="btn btn-subtle btn-sm" href={ghUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Open on GitHub</a>
		<button type="button" class="icon-btn" aria-label="Close the issue" title="Close (Esc)" onclick={onclose}><X size={18} /></button>
	</div>

	<div class="min-h-0 flex-1 overflow-y-auto px-4 py-4">
		{#if !issue && detail.isPending}
			<div class="flex flex-col gap-3" aria-busy="true">
				<div class="skeleton h-6 w-3/4"></div>
				<div class="skeleton h-4 w-1/2"></div>
				<div class="skeleton h-24 w-full"></div>
			</div>
		{:else if !issue}
			<h2 id="repo-issue-title" tabindex="-1" bind:this={heading} class="text-md font-semibold outline-none">Issue #{n} did not open</h2>
			<p class="mt-2 text-sm text-muted">
				{detail.error instanceof ApiRequestError && detail.error.status === 404 ? 'There is no issue with this number, or it is in a repository you cannot open.' : errorText(detail.error)}
			</p>
		{:else}
			<h2 id="repo-issue-title" tabindex="-1" bind:this={heading} class="text-lg leading-snug font-semibold outline-none">{issue.title}</h2>
			<p class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
				{#if issue.state === 'OPEN'}
					<span class="flex items-center gap-1 rounded-pill bg-success-subtle px-2 py-0.5 text-xs font-medium text-success-text"><CircleDot size={12} /> Open</span>
				{:else if closedNotPlanned(issue)}
					<span class="flex items-center gap-1 rounded-pill bg-btn-secondary px-2 py-0.5 text-xs font-medium"><CircleSlash size={12} /> Closed as {issue.stateReason === 'DUPLICATE' ? 'duplicate' : 'not planned'}</span>
				{:else}
					<span class="flex items-center gap-1 rounded-pill bg-accent-subtle px-2 py-0.5 text-xs font-medium text-link"><CircleCheck size={12} /> Closed</span>
				{/if}
				<span>Opened by {issue.author?.login ?? 'someone'} on {shortDate(issue.createdAt)}</span>
			</p>

			<dl class="mt-4 grid grid-cols-[6.5rem_1fr] items-center gap-x-3 gap-y-3 text-sm">
				<dt class="text-muted">Column</dt>
				<dd>
					{#if movable && !d?.isPullRequest}
						<select class="select h-8" aria-label="Column" value={col} onchange={(e) => moveTo(e.currentTarget.value as RepoColumn)}>
							{#each REPO_COLUMNS as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
						</select>
					{:else}
						{REPO_COLUMNS.find((c) => c.id === col)?.name}
					{/if}
				</dd>
				<dt class="text-muted">Assignees</dt>
				<dd class="flex flex-wrap items-center gap-2">
					{#each issue.assignees as a (a.login)}<span class="flex items-center gap-1.5"><Avatar user={a} size={20} />{a.login}</span>{:else}<span class="text-muted">Nobody</span>{/each}
					{#if movable && me}
						<button type="button" class="btn btn-subtle btn-sm" onclick={toggleMe}>{mine ? 'Unassign me' : 'Assign me'}</button>
					{/if}
				</dd>
				<dt class="text-muted">Labels</dt>
				<dd class="flex flex-wrap gap-1">
					{#each issue.labels as l (l.name)}<LabelChip label={l} />{:else}<span class="text-muted">None</span>{/each}
				</dd>
				{#if issue.milestone}
					<dt class="text-muted">Milestone</dt>
					<dd>{issue.milestone}</dd>
				{/if}
			</dl>

			<div class="prose-body mt-5 border-t border-line pt-4 text-sm" data-testid="repo-issue-body">
				{#if d}
					{#if d.bodyHTML}{@html sanitize(d.bodyHTML)}{:else}<span class="text-muted">No description</span>{/if}
				{:else}
					<div class="skeleton h-16 w-full"></div>
				{/if}
			</div>

			<h3 class="mt-6 mb-3 text-sm font-semibold">Comments{issue.comments ? ` (${issue.comments})` : ''}</h3>
			{#if d}
				<ol class="flex flex-col gap-4">
					{#each d.commentList as c (c.id)}
						<li class="flex gap-2.5">
							<Avatar user={c.author} size={24} />
							<div class="min-w-0 flex-1">
								<p class="text-xs text-muted"><span class="font-semibold text-fg">{c.author?.login ?? 'ghost'}</span> on {shortDate(c.createdAt)}</p>
								<div class="prose-body mt-1 text-sm">{@html sanitize(c.bodyHTML)}</div>
							</div>
						</li>
					{:else}
						<li class="text-sm text-muted">No comments yet.</li>
					{/each}
				</ol>
				{#if d.moreComments}<p class="mt-3 text-sm"><a class="text-link underline" href={ghUrl} target="_blank" rel="noopener noreferrer">Read the rest of the comments on GitHub</a></p>{/if}
			{/if}

			{#if viewer.signedIn}
				<form class="mt-4 flex flex-col gap-2" onsubmit={send}>
					<label class="sr-only" for="repo-comment">Comment</label>
					<textarea id="repo-comment" class="input min-h-20 text-sm" placeholder="Leave a comment (Markdown works)" bind:value={comment} onkeydown={onCommentKey}></textarea>
					<span class="flex justify-end"><button type="submit" class="btn btn-primary btn-sm" disabled={!comment.trim() || sending}>{sending ? 'Sending…' : 'Comment'}</button></span>
				</form>
			{:else}
				<a class="btn btn-secondary mt-4" href={repoSignIn(page.url.pathname)} data-sveltekit-reload><LogIn size={16} /> Sign in with GitHub to comment</a>
			{/if}
		{/if}
	</div>
</aside>
