<!-- The Activity section of a work item: All / Comments / History / Work log, newest or oldest first (saved per
     person), the comment box with reply starters and suggested mentions, comments with replies indented under them,
     History rows with old and new values, and the work log (its entries are comments with a hidden marker, so they
     are left out of the comment list). -->
<script lang="ts">
	import type { Attachment, Comment, Item, ItemDetail, SpaceDetail, User } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { timeAgo } from '#lib/board.js';
	import { qk } from '#lib/queries.js';
	import { ui } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { commentAnchor, commentUrl, copyText } from '#lib/share/links.js';
	import { mediaClicks } from '#lib/media/viewer.svelte.js';
	import type { PasteUploadParams } from '#lib/attachments/pasteFiles.js';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import { renderBody } from './attachmentHtml';
	import type { SmartRef, SmartTarget } from './smartLinks';
	import { activityOrderKey, historyRows, loadOrder, rowText, shown, sortByTime, type ActivityOrder, type ActivityTab, type HistoryRow } from './history';
	import { mentionSuggestions, replyBody, replyStart, STARTERS, threads, withMention } from './replies';
	import { formatDuration, isWorklogBody, parseWorklog, shortDate } from '@boardapp/shared';
	import WorkLog from './WorkLog.svelte';
	import { timeFieldIds } from './worklog';
	import { ArrowDownUp, AtSign, Clock, Reply, SmilePlus } from '@lucide/svelte';

	let {
		sid,
		iid,
		item,
		detail,
		space,
		members,
		canWrite,
		me,
		paste,
		attachments,
		findRef,
		tab = $bindable('comments')
	}: {
		sid: string;
		iid: string;
		item: Item;
		detail: ItemDetail | undefined;
		space: SpaceDetail;
		members: User[];
		canWrite: boolean;
		me: string;
		paste: PasteUploadParams;
		attachments: Attachment[];
		findRef: (r: SmartRef) => SmartTarget | null;
		tab?: ActivityTab;
	} = $props();

	const qc = useQueryClient();
	const fieldsQ = createQuery(() => ({ queryKey: ['custom-fields', sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }), staleTime: 300_000 }));
	const timeIds = $derived(timeFieldIds(fieldsQ.data?.fields ?? []));
	const commentsQ = createQuery(() => ({ queryKey: qk.comments(iid), queryFn: () => api('GET /items/:iid/comments', { params: { iid }, query: {} }) }));
	type Page = { items: Comment[]; cursor: string | null };

	/* order: newest or oldest first, per person */
	let order = $state<ActivityOrder>('newest');
	$effect(() => {
		try {
			order = loadOrder(localStorage.getItem(activityOrderKey(me)));
		} catch {
			order = 'newest';
		}
	});
	function toggleOrder() {
		order = order === 'newest' ? 'oldest' : 'newest';
		try {
			localStorage.setItem(activityOrderKey(me), order);
		} catch {
			/* private window: the order lasts until reload */
		}
	}

	/* reactions */
	const REACTIONS = [
		['THUMBS_UP', '👍'],
		['THUMBS_DOWN', '👎'],
		['LAUGH', '😄'],
		['HOORAY', '🎉'],
		['CONFUSED', '😕'],
		['HEART', '❤️'],
		['ROCKET', '🚀'],
		['EYES', '👀']
	] as const;
	type ReactionContent = (typeof REACTIONS)[number][0];
	/** Adds the reaction, or removes it when the signed-in user already gave it (like GitHub). */
	async function react(c: Comment, content: ReactionContent) {
		const mine = c.myReactions?.includes(content) ?? false;
		const bump = (d: number) =>
			qc.setQueryData<Page>(qk.comments(iid), (old) =>
				old && {
					...old,
					items: old.items.map((x) =>
						x.id === c.id
							? {
									...x,
									reactions: { ...(x.reactions ?? {}), [content]: Math.max(0, (x.reactions?.[content] ?? 0) + d) },
									myReactions: d > 0 ? [...new Set([...(x.myReactions ?? []), content])] : (x.myReactions ?? []).filter((r) => r !== content)
								}
							: x
					)
				}
			);
		bump(mine ? -1 : 1);
		try {
			if (mine) await api('DELETE /comments/:cid/reactions', { params: { cid: c.id }, query: { content } });
			else await api('POST /comments/:cid/reactions', { params: { cid: c.id }, body: { content } });
			// A refetch (live hint) may have replaced the optimistic count meanwhile: read the saved one back.
			qc.invalidateQueries({ queryKey: qk.comments(iid) });
		} catch (e) {
			bump(mine ? 1 : -1);
			toastError(e, mine ? 'Could not remove the reaction' : 'Could not add the reaction');
		}
	}

	/* new comment, replies */
	let newComment = $state('');
	let posting = $state(false);
	let replyTo = $state<Comment | null>(null);
	let replyDraft = $state('');
	const append = (c: Comment) => qc.setQueryData<Page>(qk.comments(iid), (old) => ({ items: [...(old?.items ?? []), c], cursor: old?.cursor ?? null }));
	async function postComment() {
		if (!newComment.trim()) return;
		posting = true;
		try {
			append(await api('POST /items/:iid/comments', { params: { iid }, body: { sid, body: newComment } }));
			newComment = '';
		} catch (e) {
			toastError(e, 'Could not add the comment');
		} finally {
			posting = false;
		}
	}
	function startReply(c: Comment) {
		replyTo = c;
		replyDraft = replyStart(c, me);
	}
	async function postReply() {
		const parent = replyTo;
		if (!parent || !replyDraft.trim()) return;
		posting = true;
		try {
			append(await api('POST /items/:iid/comments', { params: { iid }, body: { sid, body: replyBody(parent, replyDraft) } }));
			replyTo = null;
			replyDraft = '';
		} catch (e) {
			toastError(e, 'Could not add the reply');
		} finally {
			posting = false;
		}
	}
	const suggestions = $derived(canWrite ? mentionSuggestions({ assignees: item.assignees, author: detail?.author }, me, newComment) : []);
	function focusBox() {
		queueMicrotask(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="New comment"]')?.focus());
	}

	/* edit, delete, link */
	let editingComment = $state<string | null>(null);
	let commentDraft = $state('');
	async function saveComment(c: Comment) {
		try {
			const u = await api('PATCH /comments/:cid', { params: { cid: c.id }, body: { body: commentDraft, sid, itemId: iid } });
			qc.setQueryData<Page>(qk.comments(iid), (old) => old && { ...old, items: old.items.map((x) => (x.id === c.id ? u : x)) });
			editingComment = null;
		} catch (e) {
			toastError(e, 'Could not save the comment');
		}
	}
	async function deleteComment(c: Comment) {
		const ok = await confirmDialog({ title: 'Delete this comment?', message: 'This cannot be undone.', confirmLabel: 'Delete comment', tone: 'danger' });
		if (!ok) return;
		try {
			await api('DELETE /comments/:cid', { params: { cid: c.id }, query: { sid, itemId: iid } });
			qc.setQueryData<Page>(qk.comments(iid), (old) => old && { ...old, items: old.items.filter((x) => x.id !== c.id) });
		} catch (e) {
			toastError(e, 'Could not delete the comment');
		}
	}
	async function copyCommentLink(c: Comment) {
		if (await copyText(commentUrl(item.key, c.id))) toast('Link to comment copied');
		else toast('Could not copy the link', 'error');
	}
	/* When the page opens with #comment-<id>, scroll there and highlight it. */
	let highlighted = $state<string | null>(null);
	let anchorDone = '';
	$effect(() => {
		const items = commentsQ.data?.items;
		const hash = typeof location !== 'undefined' ? commentAnchor(location.hash) : '';
		if (!items || !hash || hash === anchorDone) return;
		const id = decodeURIComponent(hash.slice('#comment-'.length));
		if (!items.some((c) => c.id === id)) return;
		anchorDone = hash;
		if (tab === 'history' || tab === 'worklog') tab = 'comments';
		highlighted = id;
		setTimeout(() => document.getElementById(`comment-${id}`)?.scrollIntoView({ block: 'center' }));
		setTimeout(() => (highlighted = null), 4000);
	});

	/* history */
	const statusFor = (v: string | null) =>
		v ? (space.statuses.find((s) => s.id === v) ?? space.statuses.find((s) => s.name === v) ?? { id: v, name: v, color: 'GRAY', category: 'todo' as const }) : undefined;
	const statusName = (v: string | null) => statusFor(v)?.name ?? 'No status';
	const history = $derived<HistoryRow[]>(detail ? historyRows({ timeline: detail.timeline, events: detail.events }, (v) => statusName(v)) : []);
	const created = $derived<HistoryRow | null>(detail ? { at: detail.createdAt, actor: detail.author, kind: 'status', field: '', from: null, to: null } : null);

	/* the All tab: comment threads, history rows and work log entries in one time line */
	type Logged = { author: Comment['author']; minutes: number; started: string; note: string };
	type Entry = { at: string; thread?: ReturnType<typeof threads<Comment>>[number]; row?: HistoryRow; created?: boolean; logged?: Logged };
	// Work log entries are comments with a marker: they show in the Work log tab (and All), never as comments.
	const comments = $derived((commentsQ.data?.items ?? []).filter((c) => !isWorklogBody(c.body)));
	const loggedRows = $derived(
		(commentsQ.data?.items ?? []).flatMap((c) => {
			const p = parseWorklog(c.body);
			return p ? [{ at: c.createdAt, logged: { author: c.author, minutes: p.meta.m, started: p.meta.d, note: p.note } }] : [];
		})
	);
	const year = new Date().getFullYear();
	const entries = $derived.by((): Entry[] => {
		const ts = threads(comments, order);
		const list: Entry[] = [];
		if (tab === 'all' || tab === 'comments') list.push(...ts.map((t) => ({ at: t.comment.createdAt, thread: t })));
		if (tab === 'all' || tab === 'history') {
			list.push(...history.map((r) => ({ at: r.at, row: r })));
			if (created) list.push({ at: created.at, created: true });
		}
		if (tab === 'all') list.push(...loggedRows);
		return sortByTime(list, order);
	});
	const tabs: [ActivityTab, string][] = [
		['all', 'All'],
		['comments', 'Comments'],
		['history', 'History'],
		['worklog', 'Work log']
	];
</script>

{#snippet historyRow(r: HistoryRow)}
	<li class="flex flex-wrap items-center gap-1 text-sm" data-testid="history-row" data-field={r.field}>
		<span class="font-semibold">{r.actor?.login ?? 'Someone'}</span>
		{#if r.kind === 'status'}
			changed the status <StatusLozenge status={statusFor(r.from)} /> to <StatusLozenge status={statusFor(r.to)} />
			<span class="sr-only">from {shown(r.from)} to {shown(r.to)}</span>
		{:else}
			<span>changed <span class="font-semibold">{r.field}</span></span>
			<span class="flex min-w-0 flex-wrap items-center gap-1" aria-hidden="true">
				<span class="max-w-60 truncate rounded-sm bg-sunken px-1.5 {r.from === null ? 'text-muted' : 'line-through'}">{shown(r.from)}</span>
				<span class="text-muted">→</span>
				<span class="max-w-60 truncate rounded-sm bg-sunken px-1.5 {r.to === null ? 'text-muted' : ''}">{shown(r.to)}</span>
			</span>
			<span class="sr-only">{rowText(r)}</span>
		{/if}
		<span class="text-muted" title={r.at}>{timeAgo(r.at)}</span>
	</li>
{/snippet}

{#snippet commentBody(c: Comment, isReply: boolean)}
	<li class="flex scroll-mt-16 gap-2 rounded-sm transition-colors {highlighted === c.id ? 'bg-selected ring-2 ring-accent' : ''}" id={`comment-${c.id}`} data-highlighted={highlighted === c.id ? 'true' : undefined} data-reply={isReply ? 'true' : undefined}>
		<Avatar user={c.author} size={isReply ? 24 : 32} />
		<div class="min-w-0 flex-1">
			<div class="text-sm"><span class="font-semibold">{c.author?.name ?? c.author?.login ?? 'Someone'}</span> <span class="text-muted" title={c.createdAt}>{timeAgo(c.createdAt)}{c.updatedAt !== c.createdAt ? ' (edited)' : ''}</span></div>
			{#if editingComment === c.id}
				<MarkdownEditor bind:value={commentDraft} {members} rows={3} label="Edit comment" onsubmit={() => saveComment(c)} {paste} />
				<div class="mt-1 flex gap-2">
					<button class="btn btn-primary btn-sm" onclick={() => saveComment(c)}>Save</button>
					<button class="btn btn-subtle btn-sm" onclick={() => (editingComment = null)}>Cancel</button>
				</div>
			{:else}
				<div class="prose-body text-base" use:mediaClicks={() => attachments}>{@html renderBody(c.bodyHTML, attachments, findRef)}</div>
				<div class="mt-1 flex flex-wrap items-center gap-1" role="group" aria-label="Reactions">
					{#each REACTIONS.filter(([k]) => (c.reactions?.[k] ?? 0) > 0) as [k, e] (k)}
						<button class="flex items-center gap-1 rounded-pill border px-2 py-0.5 text-sm hover:bg-hover {c.myReactions?.includes(k) ? 'border-accent bg-accent-subtle' : 'border-line'}" aria-pressed={c.myReactions?.includes(k) ?? false} aria-label={`${e} ${c.reactions?.[k]}, ${c.myReactions?.includes(k) ? 'remove your' : 'react with'} ${k.toLowerCase().replace('_', ' ')}`} onclick={() => react(c, k)}><span aria-hidden="true">{e}</span>{c.reactions?.[k]}</button>
					{/each}
					{#if canWrite}
						<Menu label="Add a reaction" triggerClass="icon-btn size-6 text-muted">
							{#snippet trigger()}<SmilePlus size={14} />{/snippet}
							{#snippet children(close)}
								<div class="flex gap-0.5 px-1">
									{#each REACTIONS as [k, e] (k)}<button role="menuitem" class="rounded-sm p-1 text-base hover:bg-hover" aria-label={`React with ${k.toLowerCase().replace('_', ' ')}`} onclick={() => { close(); react(c, k); }}>{e}</button>{/each}
								</div>
							{/snippet}
						</Menu>
					{/if}
				</div>
				<div class="flex gap-2 text-sm text-muted">
					{#if canWrite}<button class="hover:underline" aria-label={`Reply to ${c.author?.login ?? 'this comment'}`} onclick={() => startReply(c)}>Reply</button>{/if}
					<button class="hover:underline" aria-label={`Copy link to this comment by ${c.author?.login ?? 'someone'}`} onclick={() => copyCommentLink(c)}>Copy link</button>
					{#if c.viewerCanUpdate}<button class="hover:underline" onclick={() => { editingComment = c.id; commentDraft = c.body; }}>Edit</button>{/if}
					{#if c.viewerCanDelete}<button class="hover:underline" onclick={() => deleteComment(c)}>Delete</button>{/if}
				</div>
			{/if}
		</div>
	</li>
{/snippet}

<section class="order-3" aria-label="Activity">
	<div class="mb-1 flex items-center gap-2">
		<h2 class="text-sm font-semibold">Activity</h2>
		<span class="flex-1"></span>
		<button class="btn btn-subtle btn-sm" onclick={toggleOrder} aria-label={order === 'newest' ? 'Newest first. Show oldest first' : 'Oldest first. Show newest first'} title="Change the order">
			<ArrowDownUp size={14} />{order === 'newest' ? 'Newest first' : 'Oldest first'}
		</button>
	</div>
	<div class="mb-3 flex items-center gap-1" role="tablist">
		<span class="mr-1 text-sm text-muted">Show:</span>
		{#each tabs as [k, n] (k)}
			<button role="tab" aria-selected={tab === k} class="rounded-sm px-2 py-0.5 text-sm {tab === k ? 'bg-selected font-semibold text-link' : 'text-muted hover:bg-hover'}" onclick={() => (tab = k)}>{n}</button>
		{/each}
	</div>
	{#if tab === 'worklog'}
		<WorkLog {sid} {iid} itemKey={item.key} ids={timeIds} {order} />
	{:else}
	{#if tab !== 'history'}
		<div class="mb-4 flex gap-2">
			{#if ui.me}<Avatar user={ui.me.user} size={32} />{/if}
			<div class="min-w-0 flex-1">
				<MarkdownEditor bind:value={newComment} {members} rows={3} placeholder="Add a comment. Type @ to mention someone." label="New comment" onsubmit={postComment} {paste} />
				{#if canWrite && (suggestions.length || !newComment.trim())}
					<div class="mt-1.5 flex flex-wrap items-center gap-1.5" data-testid="comment-helpers">
						{#if !newComment.trim()}
							{#each STARTERS as s (s)}
								<button type="button" class="rounded-pill border border-line px-2.5 py-0.5 text-xs hover:bg-hover" aria-label={`Start with: ${s}`} onclick={() => ((newComment = s), focusBox())}>{s}</button>
							{/each}
						{/if}
						{#each suggestions as login (login)}
							<button type="button" class="flex items-center gap-1 rounded-pill border border-line px-2.5 py-0.5 text-xs hover:bg-hover" aria-label={`Mention ${login}`} onclick={() => ((newComment = withMention(newComment, login)), focusBox())}><AtSign size={12} />{login}</button>
						{/each}
					</div>
				{/if}
				<div class="mt-2 flex items-center gap-2">
					<button class="btn btn-primary btn-sm" onclick={postComment} disabled={posting || !newComment.trim()}>{posting && !replyTo ? 'Saving…' : 'Comment'}</button>
					<span class="text-xs text-muted">Press M to jump here</span>
				</div>
			</div>
		</div>
	{/if}
	{#if tab !== 'history' && commentsQ.isPending}
		<div class="skeleton h-12"></div>
	{:else if tab !== 'history' && commentsQ.isError}
		<p class="text-sm text-danger-text">Could not load comments. <button class="underline" onclick={() => commentsQ.refetch()}>Try again</button></p>
	{:else}
		<ul class="flex flex-col gap-4" data-testid="activity-list" data-order={order}>
			{#each entries as e, i (e.thread ? e.thread.comment.id : `${e.at}-${i}`)}
				{#if e.thread}
					{@const t = e.thread}
					{@render commentBody(t.comment, false)}
					{#if t.replies.length || replyTo && t.replies.concat(t.comment).some((x) => x.id === replyTo!.id)}
						<li class="ml-10 border-l-2 border-line pl-3">
							<ul class="flex flex-col gap-3" aria-label={`Replies to ${t.comment.author?.login ?? 'comment'}`}>
								{#each t.replies as r (r.id)}{@render commentBody(r, true)}{/each}
							</ul>
							{#if replyTo && t.replies.concat(t.comment).some((x) => x.id === replyTo!.id)}
								<div class="mt-2" data-testid="reply-box">
									<MarkdownEditor bind:value={replyDraft} {members} rows={2} label={`Reply to ${replyTo.author?.login ?? 'comment'}`} onsubmit={postReply} {paste} />
									<div class="mt-1 flex gap-2">
										<button class="btn btn-primary btn-sm" onclick={postReply} disabled={posting || !replyDraft.trim()}><Reply size={14} />{posting ? 'Saving…' : 'Reply'}</button>
										<button class="btn btn-subtle btn-sm" onclick={() => (replyTo = null)}>Cancel</button>
									</div>
								</div>
							{/if}
						</li>
					{/if}
				{:else if e.row}
					{@render historyRow(e.row)}
				{:else if e.logged}
					<li class="flex flex-wrap items-center gap-1 text-sm" data-testid="activity-worklog">
						<Clock size={14} class="text-muted" aria-hidden="true" />
						<span class="font-semibold">{e.logged.author?.login ?? 'Someone'}</span> logged <span class="font-semibold">{formatDuration(e.logged.minutes)}</span>
						<span class="text-muted">for {shortDate(e.logged.started, year)}{e.logged.note ? `: ${e.logged.note}` : ''}</span>
						<span class="text-muted" title={e.at}>{timeAgo(e.at)}</span>
					</li>
				{:else if e.created && detail}
					<li class="text-sm"><span class="font-semibold">{detail.author?.login ?? 'Someone'}</span> created this item <span class="text-muted">{timeAgo(detail.createdAt)}</span></li>
				{/if}
			{:else}
				{#if tab === 'comments'}<li class="text-sm text-muted">No comments yet.</li>{/if}
			{/each}
		</ul>
		{#if tab === 'history'}
			<p class="mt-3 text-xs text-muted" data-testid="history-note">
				History shows changes from the GitHub timeline and the Project field changes made in this app (priority, story points, sprint, dates, estimate and custom fields). Field changes made directly on github.com, other than status, are not recorded.
			</p>
		{/if}
	{/if}
	{/if}
</section>
