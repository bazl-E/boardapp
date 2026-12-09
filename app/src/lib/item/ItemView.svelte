<!-- S13: one work item. Used in the side panel and on the full page. -->
<script lang="ts">
	import type { Comment, Item, ItemDetail, ItemRef } from '@boardapp/shared';
	import { isFlagged } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '$lib/api';
	import { fmtDate, timeAgo } from '$lib/board';
	import { newRequestId, qk, replaceItem } from '$lib/queries';
	import { getSpaceCtx, ui } from '$lib/ui.svelte';
	import { toast, toastError } from '$lib/toast.svelte';
	import { patchItem, setField, usersFor } from './actions';
	import { sanitize } from './sanitize';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import ItemSearch from './ItemSearch.svelte';
	import TypeIcon from '$lib/ui/TypeIcon.svelte';
	import PriorityIcon from '$lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '$lib/ui/StatusLozenge.svelte';
	import Avatar from '$lib/ui/Avatar.svelte';
	import LabelPicker from '$lib/ui/LabelPicker.svelte';
	import Menu from '$lib/ui/Menu.svelte';
	import { ChevronDown, Copy, ExternalLink, Eye, EyeOff, Flag, Link2, Maximize2, Plus, Trash2, X } from '@lucide/svelte';

	let { sid, iid, preview, mode = 'panel', onclose }: { sid: string; iid: string; preview?: Item; mode?: 'panel' | 'page'; onclose?: () => void } = $props();

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const detailQ = createQuery(() => ({ queryKey: qk.item(iid), queryFn: () => api('GET /items/:iid', { params: { iid }, query: { sid } }) }));
	const commentsQ = createQuery(() => ({ queryKey: qk.comments(iid), queryFn: () => api('GET /items/:iid/comments', { params: { iid }, query: {} }) }));
	const membersQ = createQuery(() => ({ queryKey: qk.members(sid), queryFn: () => api('GET /spaces/:sid/members', { params: { sid }, query: {} }), staleTime: 300_000 }));
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }), staleTime: 300_000 }));

	const d = $derived(detailQ.data);
	// While the detail loads, show what the list already knows.
	const it = $derived<Item | undefined>(d ?? preview);
	const canEdit = $derived(ctx.canWrite && (d?.viewerCanUpdate ?? true));
	const members = $derived(membersQ.data?.users ?? []);
	const status = $derived(space.statuses.find((s) => s.id === it?.statusId));
	const priority = $derived(space.priorities.find((p) => p.id === it?.priorityId));
	const fullHref = $derived(it ? `/s/${ctx.key}/item/${it.number}` : '');
	const all = $derived(ctx.items ?? []);
	const me = $derived(ui.me?.user.login ?? '');

	/* title */
	let editingTitle = $state(false);
	let titleDraft = $state('');
	function startTitle() {
		if (!canEdit || !it) return;
		titleDraft = it.title;
		editingTitle = true;
	}
	async function saveTitle() {
		// Only an open edit saves: Escape (and Enter) close the editor first, and the blur that follows
		// when the input unmounts must not save the draft again (BUG-03).
		if (!editingTitle) return;
		editingTitle = false;
		const t = titleDraft.trim();
		if (!it || !t || t === it.title) return;
		await patchItem(qc, sid, it, { title: t }, { title: t });
	}

	/* description */
	let editingBody = $state(false);
	let bodyDraft = $state('');
	let savingBody = $state(false);
	async function saveBody() {
		if (!it) return;
		savingBody = true;
		const r = await patchItem(qc, sid, it, { body: bodyDraft }, {});
		savingBody = false;
		if (r) editingBody = false;
	}

	/* fields */
	const setStatus = (v: string) => it && setField(qc, sid, it, { field: 'status', value: v });
	function setAssignees(logins: string[]) {
		if (!it) return;
		patchItem(qc, sid, it, { assignees: logins }, { assignees: usersFor(logins, members) });
	}
	function setLabels(names: string[]) {
		if (!it) return;
		const known = labelsQ.data?.labels ?? [];
		const labels = names.map((n) => known.find((l) => l.name === n) ?? { name: n, color: 'ededed' });
		patchItem(qc, sid, it, { labels: names }, { labels, flagged: names.includes('flagged') });
	}
	async function createLabel(name: string) {
		try {
			await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name }] } });
			qc.invalidateQueries({ queryKey: qk.labels(sid) });
		} catch (e) {
			toastError(e, 'Could not create the label');
		}
	}
	function toggleFlag() {
		if (!it) return;
		const names = it.labels.map((l) => l.name);
		setLabels(isFlagged(it) ? names.filter((n) => n !== 'flagged') : [...names, 'flagged']);
	}
	async function setParent(pid: string) {
		if (!it) return;
		try {
			if (pid) await api('POST /items/:iid/children', { params: { iid: pid }, body: { sid, childId: it.id } });
			else if (it.parentId) await api('DELETE /items/:iid/children/:cid', { params: { iid: it.parentId, cid: it.id }, query: { sid } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.map((x) => (x.id === it!.id ? { ...x, parentId: pid || null } : x)));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
		} catch (e) {
			toastError(e, 'Could not change the parent');
		}
	}

	/* children */
	let addingChild = $state(false);
	let childTitle = $state('');
	async function addChild(e: SubmitEvent) {
		e.preventDefault();
		const t = childTitle.trim();
		if (!t || !it) return;
		childTitle = '';
		try {
			const c = await api('POST /spaces/:sid/items', {
				params: { sid },
				body: { repo: it.repo, type: 'Subtask', title: t, parentId: it.id, fields: it.sprintId ? [{ field: 'sprint', value: it.sprintId }] : [], clientRequestId: newRequestId() }
			});
			// The parent's sub-issue count comes back with the live hint (it names the parent too).
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, c));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
		} catch (err) {
			toastError(err, 'Could not add the sub-task');
		}
	}

	/* links */
	let linking = $state<'blockedBy' | 'blocking' | null>(null);
	async function addLink(target: Item) {
		if (!it) return;
		const kind = linking;
		linking = null;
		try {
			if (kind === 'blockedBy') await api('POST /items/:iid/blocked-by', { params: { iid: it.id }, body: { sid, issueId: target.id } });
			else await api('POST /items/:iid/blocked-by', { params: { iid: target.id }, body: { sid, issueId: it.id } });
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			qc.invalidateQueries({ queryKey: qk.item(target.id) });
		} catch (e) {
			toastError(e, 'Could not add the link');
		}
	}
	async function removeLink(kind: 'blockedBy' | 'blocking', ref: ItemRef) {
		if (!it) return;
		try {
			if (kind === 'blockedBy') await api('DELETE /items/:iid/blocked-by', { params: { iid: it.id }, body: { sid, issueId: ref.id } });
			else await api('DELETE /items/:iid/blocked-by', { params: { iid: ref.id }, body: { sid, issueId: it.id } });
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
		} catch (e) {
			toastError(e, 'Could not remove the link');
		}
	}

	/* close with resolution */
	let closing = $state<'duplicate' | null>(null);
	async function closeAs(reason: 'completed' | 'not_planned' | 'duplicate', duplicateOf?: string) {
		if (!it) return;
		closing = null;
		try {
			const r = await api('POST /items/:iid/close', { params: { iid: it.id }, body: { sid, reason, duplicateOf } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, r));
			qc.invalidateQueries({ queryKey: qk.item(it.id) });
			toast(`${it.key} closed`, 'success');
		} catch (e) {
			toastError(e, 'Could not close the item');
		}
	}

	async function toggleWatch() {
		if (!d) return;
		const next = !d.watching;
		qc.setQueryData<ItemDetail>(qk.item(iid), (old) => old && { ...old, watching: next });
		try {
			if (next) await api('PUT /items/:iid/watch', { params: { iid }, body: { sid } });
			else await api('DELETE /items/:iid/watch', { params: { iid } });
		} catch (e) {
			qc.setQueryData<ItemDetail>(qk.item(iid), (old) => old && { ...old, watching: !next });
			toastError(e, 'Could not change watching');
		}
	}

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(location.origin + fullHref);
			toast('Link copied');
		} catch {
			toast('Could not copy the link', 'error');
		}
	}

	/* comments */
	let tab = $state<'comments' | 'activity'>('comments');
	let newComment = $state('');
	let posting = $state(false);
	let editingComment = $state<string | null>(null);
	let commentDraft = $state('');
	async function postComment() {
		if (!newComment.trim() || !it) return;
		posting = true;
		try {
			const c = await api('POST /items/:iid/comments', { params: { iid: it.id }, body: { sid, body: newComment } });
			qc.setQueryData<{ items: Comment[]; cursor: string | null }>(qk.comments(iid), (old) => ({ items: [...(old?.items ?? []), c], cursor: old?.cursor ?? null }));
			newComment = '';
		} catch (e) {
			toastError(e, 'Could not add the comment');
		} finally {
			posting = false;
		}
	}
	async function saveComment(c: Comment) {
		try {
			const u = await api('PATCH /comments/:cid', { params: { cid: c.id }, body: { body: commentDraft, sid, itemId: iid } });
			qc.setQueryData<{ items: Comment[]; cursor: string | null }>(qk.comments(iid), (old) => old && { ...old, items: old.items.map((x) => (x.id === c.id ? u : x)) });
			editingComment = null;
		} catch (e) {
			toastError(e, 'Could not save the comment');
		}
	}
	async function deleteComment(c: Comment) {
		if (!confirm('Delete this comment? This cannot be undone.')) return;
		try {
			await api('DELETE /comments/:cid', { params: { cid: c.id }, query: { sid, itemId: iid } });
			qc.setQueryData<{ items: Comment[]; cursor: string | null }>(qk.comments(iid), (old) => old && { ...old, items: old.items.filter((x) => x.id !== c.id) });
		} catch (e) {
			toastError(e, 'Could not delete the comment');
		}
	}

	/** Timeline entries hold an option id, or the name GitHub recorded when the option is gone. */
	const statusFor = (v: string | null) =>
		v ? (space.statuses.find((s) => s.id === v) ?? space.statuses.find((s) => s.name === v) ?? { id: v, name: v, color: 'GRAY', category: 'todo' as const }) : undefined;
	const statusName = (v: string | null) => statusFor(v)?.name ?? 'No status';
	const childDone = $derived(d ? d.children.filter((c) => c.state === 'CLOSED').length : 0);
</script>

{#snippet refRow(r: ItemRef, onremove?: () => void)}
	<li class="group flex items-center gap-2 rounded-sm px-2 py-1 hover:bg-hover">
		<TypeIcon type={r.type} label={false} />
		<a href={`/s/${ctx.key}/item/${r.number}`} class="font-mono text-xs text-muted {r.state === 'CLOSED' ? 'line-through' : ''}">{r.key}</a>
		<span class="min-w-0 flex-1 truncate text-sm">{r.title}</span>
		<StatusLozenge status={space.statuses.find((s) => s.id === r.statusId)} />
		{#if onremove && canEdit}<button class="icon-btn size-6 opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label={`Remove link to ${r.key}`} onclick={onremove}><X size={14} /></button>{/if}
	</li>
{/snippet}

{#if detailQ.isError && !it}
	<div class="p-6">
		<p class="mb-3">We could not load this work item. {(detailQ.error as Error).message}</p>
		<button class="btn btn-secondary" onclick={() => detailQ.refetch()}>Try again</button>
	</div>
{:else if !it}
	<div class="flex flex-col gap-3 p-6" aria-busy="true"><div class="skeleton h-5 w-32"></div><div class="skeleton h-8 w-3/4"></div><div class="skeleton h-32"></div></div>
{:else}
	<div class="flex items-center gap-2 border-b border-line px-5 py-2">
		<TypeIcon type={it.type} size={20} />
		<span class="font-mono text-sm text-muted {it.state === 'CLOSED' ? 'line-through' : ''}">{it.key}</span>
		<button class="icon-btn size-7" aria-label="Copy link" title="Copy link" onclick={copyLink}><Copy size={14} /></button>
		<span class="flex-1"></span>
		{#if d}
			<button class="btn btn-subtle btn-sm" aria-pressed={d.watching} onclick={toggleWatch} title={d.watching ? 'You get notified about changes. Click to stop.' : 'Get notified about changes'}>
				{#if d.watching}<Eye size={14} /> Watching{:else}<EyeOff size={14} /> Watch{/if}
			</button>
		{/if}
		{#if d?.url}<a class="icon-btn size-7" href={d.url} target="_blank" rel="noopener noreferrer" aria-label="Open on GitHub" title="Open on GitHub"><ExternalLink size={16} /></a>{/if}
		{#if mode === 'panel'}<a class="icon-btn size-7" href={fullHref} aria-label="Open full page" title="Open full page"><Maximize2 size={16} /></a>{/if}
		{#if onclose}<button class="icon-btn size-7" aria-label="Close" onclick={onclose}><X size={18} /></button>{/if}
	</div>

	<div class="min-h-0 flex-1 overflow-auto px-5 py-4">
		{#if isFlagged(it)}
			<div class="mb-3 flex items-center gap-2 rounded-sm border-l-[3px] border-flagged-edge bg-flagged-bg px-3 py-1.5 text-sm"><Flag size={14} class="fill-current text-flagged-icon" /> Flagged</div>
		{/if}
		{#if editingTitle}
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="input mb-3 h-auto py-1 text-xl font-semibold"
				aria-label="Title"
				bind:value={titleDraft}
				autofocus
				maxlength="256"
				onblur={saveTitle}
				onkeydown={(e) => {
					if (e.key === 'Enter') saveTitle();
					if (e.key === 'Escape') {
						e.stopPropagation();
						editingTitle = false;
					}
				}}
			/>
		{:else}
			<h1 class="mb-3 text-xl">
				<button class="w-full rounded-sm text-left {canEdit ? 'hover:bg-hover' : 'cursor-default'}" onclick={startTitle} disabled={!canEdit} title={canEdit ? 'Edit title' : undefined}>{it.title}</button>
			</h1>
		{/if}

		<div class="mb-4 flex flex-wrap items-center gap-2">
			{#if canEdit}
				<Menu label={`Status: ${status?.name ?? 'none'}, change status`} triggerClass="flex items-center gap-1 rounded-xs hover:ring-1 hover:ring-current">
					{#snippet trigger()}<StatusLozenge {status} size="md" /><ChevronDown size={14} />{/snippet}
					{#snippet children(close)}
						{#each space.statuses as s (s.id)}
							<button role="menuitem" class="menu-item" onclick={() => { close(); setStatus(s.id); }}><StatusLozenge status={s} /></button>
						{/each}
					{/snippet}
				</Menu>
				{#if it.state === 'OPEN'}
					<Menu label="Close with a resolution" triggerClass="btn btn-secondary btn-sm">
						{#snippet trigger()}Close<ChevronDown size={14} />{/snippet}
						{#snippet children(close)}
							<button role="menuitem" class="menu-item" onclick={() => { close(); closeAs('completed'); }}>Done</button>
							<button role="menuitem" class="menu-item" onclick={() => { close(); closeAs('not_planned'); }}>Won't do</button>
							<button role="menuitem" class="menu-item" onclick={() => { close(); closing = 'duplicate'; }}>Duplicate of…</button>
						{/snippet}
					</Menu>
				{:else}
					<span class="text-sm text-muted">Resolved: {it.stateReason === 'NOT_PLANNED' ? "won't do" : it.stateReason === 'DUPLICATE' ? 'duplicate' : 'done'}</span>
				{/if}
				<button class="btn btn-subtle btn-sm" onclick={toggleFlag}><Flag size={14} />{isFlagged(it) ? 'Remove flag' : 'Flag'}</button>
			{:else}
				<StatusLozenge {status} size="md" />
			{/if}
		</div>
		{#if closing === 'duplicate'}
			<div class="mb-4 rounded-sm border border-line p-2">
				<p class="mb-1 text-sm">Which item does this duplicate?</p>
				<ItemSearch items={all} exclude={[it.id]} onselect={(t) => closeAs('duplicate', t.id)} />
				<button class="btn btn-subtle btn-sm mt-1" onclick={() => (closing = null)}>Cancel</button>
			</div>
		{/if}

		<div class={mode === 'page' ? 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]' : 'flex flex-col gap-5'}>
			<div class={mode === 'panel' ? 'contents' : 'flex min-w-0 flex-col gap-5'}>
				<section class="order-1">
					<h2 class="mb-1 text-sm font-semibold">Description</h2>
					{#if editingBody}
						<MarkdownEditor bind:value={bodyDraft} {members} rows={8} label="Description" onsubmit={saveBody} />
						<div class="mt-2 flex gap-2">
							<button class="btn btn-primary btn-sm" onclick={saveBody} disabled={savingBody}>{savingBody ? 'Saving…' : 'Save'}</button>
							<button class="btn btn-subtle btn-sm" onclick={() => (editingBody = false)}>Cancel</button>
						</div>
					{:else if d}
						<button
							class="prose-body block w-full rounded-sm p-1 text-left {canEdit ? 'hover:bg-hover' : 'cursor-default'}"
							disabled={!canEdit}
							onclick={() => {
								bodyDraft = d.body;
								editingBody = true;
							}}
						>
							{#if d.bodyHTML}{@html sanitize(d.bodyHTML)}{:else}<span class="text-muted">{canEdit ? 'Add a description…' : 'No description'}</span>{/if}
						</button>
					{:else}
						<div class="skeleton h-16"></div>
					{/if}
				</section>

				{#if d}
					<section class="order-3">
						<div class="mb-1 flex items-center gap-2">
							<h2 class="text-sm font-semibold">Child items</h2>
							{#if d.children.length}<span class="text-xs text-muted">{childDone} of {d.children.length} done</span>{/if}
							{#if canEdit && it.type !== 'Subtask'}<button class="btn btn-subtle btn-sm ml-auto" onclick={() => (addingChild = true)}><Plus size={14} /> Add sub-task</button>{/if}
						</div>
						{#if d.children.length}
							<div class="mb-1 h-1.5 overflow-hidden rounded-pill bg-sunken" role="progressbar" aria-valuemin="0" aria-valuemax={d.children.length} aria-valuenow={childDone} aria-label="Child items done">
								<div class="h-full bg-success" style="width:{(childDone / d.children.length) * 100}%"></div>
							</div>
							<ul>{#each d.children as c (c.id)}{@render refRow(c)}{/each}</ul>
						{:else if !addingChild}
							<p class="text-sm text-muted">No child items.</p>
						{/if}
						{#if addingChild}
							<form class="mt-1 flex gap-2" onsubmit={addChild}>
								<!-- svelte-ignore a11y_autofocus -->
								<input class="input" placeholder="Sub-task title" aria-label="Sub-task title" bind:value={childTitle} autofocus onkeydown={(e) => e.key === 'Escape' && (addingChild = false)} />
								<button class="btn btn-primary btn-sm h-8">Add</button>
							</form>
						{/if}
					</section>

					<section class="order-3">
						<div class="mb-1 flex items-center gap-2">
							<h2 class="text-sm font-semibold">Linked items</h2>
							{#if canEdit}
								<Menu label="Add a link" triggerClass="btn btn-subtle btn-sm ml-auto">
									{#snippet trigger()}<Link2 size={14} /> Link{/snippet}
									{#snippet children(close)}
										<button role="menuitem" class="menu-item" onclick={() => { close(); linking = 'blockedBy'; }}>Is blocked by…</button>
										<button role="menuitem" class="menu-item" onclick={() => { close(); linking = 'blocking'; }}>Blocks…</button>
									{/snippet}
								</Menu>
							{/if}
						</div>
						{#if linking}
							<div class="mb-2 rounded-sm border border-line p-2">
								<p class="mb-1 text-sm">{linking === 'blockedBy' ? 'This item is blocked by' : 'This item blocks'}</p>
								<ItemSearch items={all} exclude={[it.id]} onselect={addLink} />
								<button class="btn btn-subtle btn-sm mt-1" onclick={() => (linking = null)}>Cancel</button>
							</div>
						{/if}
						{#if d.blockedBy.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">Blocked by</h3>
							<ul>{#each d.blockedBy as r (r.id)}{@render refRow(r, () => removeLink('blockedBy', r))}{/each}</ul>
						{/if}
						{#if d.blocking.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">Blocking</h3>
							<ul>{#each d.blocking as r (r.id)}{@render refRow(r, () => removeLink('blocking', r))}{/each}</ul>
						{/if}
						{#if d.relatedRefs.length}
							<h3 class="mt-1 text-xs font-semibold text-muted">Related</h3>
							<ul>{#each d.relatedRefs as r (r.id)}{@render refRow(r)}{/each}</ul>
						{/if}
						{#if !d.blockedBy.length && !d.blocking.length && !d.relatedRefs.length && !linking}<p class="text-sm text-muted">No linked items.</p>{/if}
					</section>
				{/if}

				<section class="order-3">
					<div class="mb-2 flex gap-1 border-b border-line" role="tablist">
						<button role="tab" aria-selected={tab === 'comments'} class="-mb-px border-b-2 px-2 py-1 text-sm {tab === 'comments' ? 'border-accent font-semibold text-link' : 'border-transparent text-muted'}" onclick={() => (tab = 'comments')}>Comments</button>
						<button role="tab" aria-selected={tab === 'activity'} class="-mb-px border-b-2 px-2 py-1 text-sm {tab === 'activity' ? 'border-accent font-semibold text-link' : 'border-transparent text-muted'}" onclick={() => (tab = 'activity')}>Activity</button>
					</div>
					{#if tab === 'comments'}
						<div class="mb-4">
							<MarkdownEditor bind:value={newComment} {members} rows={3} placeholder="Add a comment. Type @ to mention someone." label="New comment" onsubmit={postComment} />
							<button class="btn btn-primary btn-sm mt-2" onclick={postComment} disabled={posting || !newComment.trim()}>{posting ? 'Saving…' : 'Comment'}</button>
						</div>
						{#if commentsQ.isPending}
							<div class="skeleton h-12"></div>
						{:else if commentsQ.isError}
							<p class="text-sm text-danger-text">Could not load comments. <button class="underline" onclick={() => commentsQ.refetch()}>Try again</button></p>
						{:else}
							<ul class="flex flex-col gap-4">
								{#each commentsQ.data.items as c (c.id)}
									<li class="flex gap-2">
										<Avatar user={c.author} size={32} />
										<div class="min-w-0 flex-1">
											<div class="text-sm"><span class="font-semibold">{c.author?.name ?? c.author?.login ?? 'Someone'}</span> <span class="text-muted" title={c.createdAt}>{timeAgo(c.createdAt)}{c.updatedAt !== c.createdAt ? ' (edited)' : ''}</span></div>
											{#if editingComment === c.id}
												<MarkdownEditor bind:value={commentDraft} {members} rows={3} label="Edit comment" onsubmit={() => saveComment(c)} />
												<div class="mt-1 flex gap-2">
													<button class="btn btn-primary btn-sm" onclick={() => saveComment(c)}>Save</button>
													<button class="btn btn-subtle btn-sm" onclick={() => (editingComment = null)}>Cancel</button>
												</div>
											{:else}
												<div class="prose-body text-base">{@html sanitize(c.bodyHTML)}</div>
												{#if c.viewerCanUpdate || c.viewerCanDelete}
													<div class="flex gap-2 text-sm text-muted">
														{#if c.viewerCanUpdate}<button class="hover:underline" onclick={() => { editingComment = c.id; commentDraft = c.body; }}>Edit</button>{/if}
														{#if c.viewerCanDelete}<button class="hover:underline" onclick={() => deleteComment(c)}>Delete</button>{/if}
													</div>
												{/if}
											{/if}
										</div>
									</li>
								{:else}
									<li class="text-sm text-muted">No comments yet.</li>
								{/each}
							</ul>
						{/if}
					{:else if d}
						<ul class="flex flex-col gap-3">
							<li class="text-sm"><span class="font-semibold">{d.author?.login ?? 'Someone'}</span> created this item <span class="text-muted">{timeAgo(d.createdAt)}</span></li>
							{#each d.timeline as t, i (i)}
								<li class="flex flex-wrap items-center gap-1 text-sm">
									<span class="font-semibold">{t.actor?.login ?? 'Someone'}</span> changed the status
									<StatusLozenge status={statusFor(t.from)} /> to <StatusLozenge status={statusFor(t.to)} />
									<span class="text-muted" title={t.at}>{timeAgo(t.at)}</span>
									<span class="sr-only">from {statusName(t.from)} to {statusName(t.to)}</span>
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			</div>

			<aside class="flex flex-col gap-3 rounded-md border border-line p-3 {mode === 'panel' ? 'order-2' : 'self-start'}" aria-label="Details">
				<h2 class="text-sm font-semibold">Details</h2>
				<div>
					<span class="field-label">Assignees</span>
					<div class="flex flex-wrap items-center gap-1">
						{#each it.assignees as a (a.login)}
							<span class="flex items-center gap-1 rounded-pill bg-sunken py-0.5 pr-2 pl-0.5 text-sm">
								<Avatar user={a} size={20} />{a.name ?? a.login}
								{#if canEdit}<button aria-label={`Unassign ${a.login}`} class="text-muted hover:text-fg" onclick={() => setAssignees(it!.assignees.map((x) => x.login).filter((l) => l !== a.login))}><X size={12} /></button>{/if}
							</span>
						{:else}
							<span class="text-sm text-muted">Unassigned</span>
						{/each}
					</div>
					{#if canEdit}
						<div class="mt-1 flex gap-2">
							<select
								class="input h-7 text-sm"
								aria-label="Add an assignee"
								value=""
								onchange={(e) => {
									const v = (e.currentTarget as HTMLSelectElement).value;
									if (v) setAssignees([...it!.assignees.map((x) => x.login), v]);
									(e.currentTarget as HTMLSelectElement).value = '';
								}}
							>
								<option value="">Add someone…</option>
								{#each members.filter((m) => m.assignable !== false && !it!.assignees.some((a) => a.login === m.login)) as m (m.login)}<option value={m.login}>{m.name ?? m.login}</option>{/each}
							</select>
							{#if me && !it.assignees.some((a) => a.login === me)}
								<button class="btn btn-subtle btn-sm shrink-0 text-link" onclick={() => setAssignees([...it!.assignees.map((x) => x.login), me])}>Assign to me</button>
							{/if}
						</div>
					{/if}
				</div>
				<div>
					<span class="field-label">Reporter</span>
					<span class="flex items-center gap-1 text-sm">{#if d?.author}<Avatar user={d.author} size={20} />{d.author.name ?? d.author.login}{:else}<span class="text-muted">Unknown</span>{/if}</span>
				</div>
				<label>
					<span class="field-label">Priority</span>
					<span class="flex items-center gap-2">
						<PriorityIcon {priority} all={space.priorities} />
						<select class="input h-7 text-sm" disabled={!canEdit} value={it.priorityId ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'priority', value: (e.currentTarget as HTMLSelectElement).value || null })}>
							<option value="">No priority</option>
							{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
						</select>
					</span>
				</label>
				<div>
					<span class="field-label">Labels</span>
					<LabelPicker all={labelsQ.data?.labels ?? []} selected={it.labels.map((l) => l.name)} onchange={setLabels} oncreate={createLabel} disabled={!canEdit} />
				</div>
				<label>
					<span class="field-label">Sprint</span>
					<select class="input h-7 text-sm" disabled={!canEdit} value={it.sprintId ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'sprint', value: (e.currentTarget as HTMLSelectElement).value || null })}>
						<option value="">Backlog (no sprint)</option>
						{#each space.sprints.filter((s) => s.state !== 'closed' || s.id === it!.sprintId) as s (s.id)}<option value={s.id}>{s.title}{s.state === 'active' ? ' (active)' : ''}</option>{/each}
					</select>
				</label>
				<div class="grid grid-cols-2 gap-2">
					<label>
						<span class="field-label">Story points</span>
						<input
							class="input h-7 text-sm"
							type="number"
							min="0"
							step="0.5"
							disabled={!canEdit}
							value={it.points ?? ''}
							onchange={(e) => {
								const v = (e.currentTarget as HTMLInputElement).value;
								setField(qc, sid, it!, { field: 'points', value: v === '' ? null : Number(v) });
							}}
						/>
					</label>
					<label>
						<span class="field-label">Due date</span>
						<input class="input h-7 text-sm" type="date" disabled={!canEdit} value={it.dueDate ?? ''} onchange={(e) => setField(qc, sid, it!, { field: 'due', value: (e.currentTarget as HTMLInputElement).value || null })} />
					</label>
				</div>
				<label>
					<span class="field-label">Parent</span>
					<select class="input h-7 text-sm" disabled={!canEdit} value={it.parentId ?? ''} onchange={(e) => setParent((e.currentTarget as HTMLSelectElement).value)}>
						<option value="">None</option>
						{#each all.filter((x) => x.id !== it!.id && x.type !== 'Subtask') as p (p.id)}<option value={p.id}>{p.key} {p.title}</option>{/each}
					</select>
				</label>
				{#if d}
					<p class="text-xs text-muted">Created {fmtDate(d.createdAt)} · Updated {timeAgo(d.updatedAt)}</p>
				{/if}
				{#if canEdit}
					<button
						class="btn btn-subtle btn-sm self-start text-danger-text"
						onclick={async () => {
							if (!confirm(`Delete ${it!.key}? This deletes the GitHub issue too.`)) return;
							try {
								await api('DELETE /items/:iid', { params: { iid: it!.id }, query: { sid } });
								qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== it!.id));
								toast(`${it!.key} deleted`);
								onclose?.();
							} catch (e) {
								toastError(e, 'Could not delete');
							}
						}}><Trash2 size={14} /> Delete</button
					>
				{/if}
			</aside>
		</div>
	</div>
{/if}
