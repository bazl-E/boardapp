<!-- Customer tickets of a space, for people who can change it. The tab exists only on copies with TICKETS=on. -->
<script lang="ts">
	import { TICKET_KEEP_DAYS, TICKET_LIMITS, type TicketDetail, type TicketFilter } from '@boardapp/shared/tickets';
	import { createInfiniteQuery, createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { itemPath } from '#lib/attachments/spaceList.js';
	import { timeAgo } from '#lib/board.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Conversation from '#lib/tickets/Conversation.svelte';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import ItemPicker from '#lib/ui/ItemPicker.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { ArrowLeft, Copy, Inbox, Settings2 } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const sid = $derived(ctx.sid ?? '');
	const on = $derived(!!ui.me?.tickets && ctx.canWrite);
	const base = $derived(`/s/${ctx.key}/tickets`);

	const FILTERS: { id: TicketFilter; label: string }[] = [
		{ id: 'open', label: 'Open' },
		{ id: 'unlinked', label: 'Needs an issue' },
		{ id: 'closed', label: 'Closed' }
	];
	let filter = $state<TicketFilter>('open');
	const tid = $derived(page.url.searchParams.get('ticket'));

	const formQ = createQuery(() => ({ queryKey: ['ticketForm', sid], queryFn: () => api('GET /spaces/:sid/ticket-form', { params: { sid } }), enabled: on && !!sid }));
	const listQ = createInfiniteQuery(() => ({
		queryKey: ['tickets', sid, filter],
		queryFn: ({ pageParam }: { pageParam: string }) => api('GET /spaces/:sid/tickets', { params: { sid }, query: { filter, ...(pageParam ? { cursor: pageParam } : {}) } }),
		initialPageParam: '',
		getNextPageParam: (p) => p.cursor ?? undefined,
		enabled: on && !!sid,
		refetchInterval: 60_000
	}));
	const tickets = $derived(listQ.data?.pages.flatMap((p) => p.tickets) ?? []);
	const oneQ = createQuery(() => ({
		queryKey: ['ticket', sid, tid],
		queryFn: () => api('GET /spaces/:sid/tickets/:tid', { params: { sid, tid: tid! } }),
		enabled: on && !!sid && !!tid,
		refetchInterval: 60_000
	}));
	const form = $derived(formQ.data?.form ?? null);
	const address = $derived(form ? `${location.origin}/support/${form.id}` : '');
	const itemOf = (id: string | null) => (id ? ctx.items?.find((i) => i.id === id) : undefined);
	const doneIds = $derived(new Set((ctx.space?.statuses ?? []).filter((s) => s.category === 'done').map((s) => s.id)));

	let busy = $state(false);
	/** Runs a change and shows its result in the open ticket and the lists. */
	async function change(fn: () => Promise<TicketDetail>, failed: string): Promise<boolean> {
		busy = true;
		try {
			qc.setQueryData(['ticket', sid, tid], await fn());
			void qc.invalidateQueries({ queryKey: ['tickets', sid] });
			return true;
		} catch (e) {
			toastError(e, failed);
			return false;
		} finally {
			busy = false;
		}
	}
	const patch = (body: { state?: 'open' | 'closed'; itemId?: string | null }) =>
		change(() => api('PATCH /spaces/:sid/tickets/:tid', { params: { sid, tid: tid! }, body }), 'Could not change the ticket');

	let answer = $state('');
	$effect(() => {
		void tid;
		answer = '';
	});
	async function send(e: SubmitEvent) {
		e.preventDefault();
		if (await change(() => api('POST /spaces/:sid/tickets/:tid/messages', { params: { sid, tid: tid! }, body: { text: answer } }), 'Could not send the answer')) answer = '';
	}
	async function remove() {
		if (!(await confirmDialog({ title: 'Delete this ticket?', message: "The customer's messages and your answers are deleted for good, and the customer's link stops working. A linked issue stays.", confirmLabel: 'Delete ticket', tone: 'danger' }))) return;
		try {
			await api('DELETE /spaces/:sid/tickets/:tid', { params: { sid, tid: tid! }, body: {} });
			toast('Ticket deleted');
			await goto(base);
			void qc.invalidateQueries({ queryKey: ['tickets', sid] });
		} catch (e) {
			toastError(e, 'Could not delete the ticket');
		}
	}

	/* A new issue for the ticket. The customer's text is not copied: the repository may be public. */
	let issueOpen = $state(false);
	let title = $state('');
	let body = $state('');
	let repo = $state('');
	const repos = $derived(ctx.space?.repos ?? []);
	const target = $derived(repos.find((r) => r.id === repo) ?? repos[0]);
	function newIssue(subject: string) {
		title = subject;
		body = '';
		repo = repos[0]?.id ?? '';
		issueOpen = true;
	}
	async function createIssue(e: SubmitEvent) {
		e.preventDefault();
		if (!target) return;
		busy = true;
		try {
			const item = await api('POST /spaces/:sid/items', { params: { sid }, body: { repo: target.id, title: title.trim(), body, clientRequestId: crypto.randomUUID() } });
			void qc.invalidateQueries({ queryKey: qk.items(sid) });
			if (await patch({ itemId: item.id })) toast(`Created ${item.key} and linked it`, 'success');
			issueOpen = false;
		} catch (err) {
			toastError(err, 'Could not create the issue');
		} finally {
			busy = false;
		}
	}

	let setupOpen = $state(false);
	let fName = $state('');
	let fIntro = $state('');
	let fOpen = $state(true);
	function setup() {
		fName = form?.name ?? `${ctx.space?.name ?? ''} support`.trim();
		fIntro = form?.intro ?? '';
		fOpen = form?.open ?? true;
		setupOpen = true;
	}
	async function saveForm(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			qc.setQueryData(['ticketForm', sid], await api('PUT /spaces/:sid/ticket-form', { params: { sid }, body: { name: fName, intro: fIntro, open: fOpen } }));
			setupOpen = false;
			toast('Form saved', 'success');
		} catch (err) {
			toastError(err, 'Could not save the form');
		} finally {
			busy = false;
		}
	}
	async function copyAddress() {
		try {
			await navigator.clipboard.writeText(address);
			toast('Form address copied');
		} catch {
			toast(`Copy this address: ${address}`);
		}
	}
</script>

<svelte:head><title>Tickets · {ctx.space?.name ?? ctx.key} · boardapp</title></svelte:head>

<main class="min-w-0 flex-1 overflow-auto p-6 max-sm:p-4">
	<div class="mx-auto w-full max-w-4xl">
		{#if !ctx.space}
			<div class="skeleton h-40"></div>
		{:else if !on}
			<h1 class="mb-2 text-xl">Tickets</h1>
			<p class="text-muted">{ui.me?.tickets ? 'Only people who can change this space can see its tickets.' : 'Tickets are off on this copy of boardapp.'}</p>
		{:else if tid}
			<a href={base} class="mb-3 inline-flex items-center gap-1 text-sm text-link"><ArrowLeft size={14} /> All tickets</a>
			{#if oneQ.isPending}
				<div class="skeleton h-40"></div>
			{:else if !oneQ.data}
				<p class="mb-2">Could not load the ticket. {oneQ.error?.message}</p>
				<button class="btn btn-secondary" onclick={() => oneQ.refetch()}>Try again</button>
			{:else}
				{@const t = oneQ.data}
				{@const item = itemOf(t.itemId)}
				<div class="mb-1 flex flex-wrap items-start gap-2">
					<h1 class="min-w-0 flex-1 text-xl break-words">{t.subject}</h1>
					<button class="btn btn-secondary" disabled={busy} onclick={() => patch({ state: t.state === 'open' ? 'closed' : 'open' })}>{t.state === 'open' ? 'Close ticket' : 'Reopen ticket'}</button>
					{#if ctx.isAdmin}<button class="btn btn-secondary text-danger-text" disabled={busy} onclick={remove}>Delete</button>{/if}
				</div>
				<p class="mb-4 text-sm break-words text-muted">{t.state === 'closed' ? 'Closed' : 'Open'} · {t.customerName ?? 'No name'} · {t.customerEmail ?? 'No email'} (not verified)</p>

				<section class="mb-6 rounded-md border border-line p-4" aria-label="Linked issue">
					<h2 class="mb-2 text-sm font-semibold">Issue</h2>
					{#if t.itemId}
						<div class="flex flex-wrap items-center gap-2 text-sm">
							{#if item}
								<a class="flex min-w-0 items-center gap-2 text-link" href={itemPath(ctx.key, item.key)}><ItemKey itemKey={item.key} /> <span class="truncate">{item.title}</span></a>
							{:else}
								<span class="text-muted">An issue that is not in this space any more, or that you cannot open.</span>
							{/if}
							<button class="btn btn-secondary ml-auto" disabled={busy} onclick={() => patch({ itemId: null })}>Unlink</button>
						</div>
					{:else}
						<div class="flex items-end gap-2 max-sm:flex-col max-sm:items-stretch">
							<div class="min-w-0 flex-1"><ItemPicker label="Link an existing issue" items={ctx.items ?? []} isDone={(i) => !!i.statusId && doneIds.has(i.statusId)} disabled={busy} onpick={(i) => i && patch({ itemId: i.id })} /></div>
							<button class="btn btn-secondary" disabled={busy} onclick={() => newIssue(t.subject)}>Create issue</button>
						</div>
					{/if}
					<p class="mt-2 text-xs text-muted">The customer never sees the issue, the repository or who answered.</p>
				</section>

				<Conversation messages={t.messages.map((m) => ({ who: m.from === 'team' ? (m.login ?? 'A former member') : (t.customerName ?? 'Customer'), own: m.from === 'team', text: m.text, at: m.at }))} />
				<form class="mt-6" onsubmit={send}>
					<label class="field-label" for="answer">Answer, sent as {form?.name ?? 'your team'}</label>
					<textarea id="answer" class="input h-auto! py-2" rows="4" required maxlength={TICKET_LIMITS.text} bind:value={answer}></textarea>
					<div class="mt-3 flex flex-wrap items-center gap-3">
						<button class="btn btn-primary" disabled={busy || !answer.trim()}>Send answer</button>
						<span class="text-xs text-muted">The customer reads it on their private page. boardapp does not email it.</span>
					</div>
				</form>
			{/if}
		{:else}
			<div class="mb-4 flex flex-wrap items-center gap-2">
				<h1 class="text-xl">Tickets</h1>
				{#if ctx.isAdmin && formQ.data}<button class="btn btn-secondary ml-auto" onclick={setup}><Settings2 size={16} /> {form ? 'Form settings' : 'Set up the form'}</button>{/if}
			</div>
			{#if form}
				<div class="mb-4 flex flex-wrap items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text">
					{#if form.open}
						<span class="min-w-0 flex-1 break-all">Customers write at {address}</span>
						<button class="btn btn-secondary" onclick={copyAddress}><Copy size={14} /> Copy address</button>
					{:else}
						<span>The form is closed. Customers can still open and answer the tickets they sent.</span>
					{/if}
				</div>
			{/if}
			<div class="mb-4 flex gap-1" role="group" aria-label="Which tickets">
				{#each FILTERS as f (f.id)}
					<button class="btn {filter === f.id ? 'btn-primary' : 'btn-secondary'}" aria-pressed={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
				{/each}
			</div>
			{#if listQ.isPending}
				<div class="flex flex-col gap-2">{#each [1, 2, 3] as i (i)}<div class="skeleton h-12"></div>{/each}</div>
			{:else if listQ.isError}
				<p class="mb-2">Could not load the tickets. {listQ.error.message}</p>
				<button class="btn btn-secondary" onclick={() => listQ.refetch()}>Try again</button>
			{:else if !tickets.length}
				<div class="flex flex-col items-center gap-2 rounded-md border border-dashed border-line px-6 py-12 text-center">
					<Inbox size={32} class="text-muted" />
					<h2 class="text-md">No tickets here</h2>
					<p class="max-w-md text-sm text-muted">{form ? 'New tickets from the form show up here.' : ctx.isAdmin ? 'Set up the form, then give its address to your customers.' : 'A space admin can set up the form for customers.'}</p>
				</div>
			{:else}
				<ul class="divide-y divide-line rounded-md border border-line">
					{#each tickets as t (t.id)}
						{@const item = itemOf(t.itemId)}
						<li>
							<a href={`${base}?ticket=${encodeURIComponent(t.id)}`} class="flex items-center gap-3 px-3 py-2 text-sm hover:bg-hover">
								<span class="min-w-0 flex-1">
									<span class="block truncate font-semibold">{t.subject}</span>
									<span class="block truncate text-xs text-muted">{t.customerName ?? 'No name'} · {timeAgo(t.updatedAt)}{t.waiting && t.state === 'open' ? ' · waiting for an answer' : ''}</span>
								</span>
								{#if item}<ItemKey itemKey={item.key} compact />{:else if !t.itemId}<span class="text-xs whitespace-nowrap text-muted">No issue</span>{/if}
							</a>
						</li>
					{/each}
				</ul>
				{#if listQ.hasNextPage}<button class="btn btn-secondary mt-3" disabled={listQ.isFetchingNextPage} onclick={() => listQ.fetchNextPage()}>Load more</button>{/if}
			{/if}
		{/if}
	</div>
</main>

<Modal bind:open={issueOpen} title="Create an issue for this ticket">
	<form id="ticket-issue" class="flex flex-col gap-4" onsubmit={createIssue}>
		{#if repos.length > 1}
			<div>
				<label class="field-label" for="i-repo">Repository</label>
				<select id="i-repo" class="input" bind:value={repo}>{#each repos as r (r.id)}<option value={r.id}>{r.fullName}</option>{/each}</select>
			</div>
		{/if}
		<div>
			<label class="field-label" for="i-title">Title</label>
			<input id="i-title" class="input" required maxlength="256" bind:value={title} />
		</div>
		<div>
			<label class="field-label" for="i-body">Description</label>
			<textarea id="i-body" class="input h-auto! py-2" rows="6" bind:value={body}></textarea>
		</div>
		<p class="text-xs text-muted">Everyone who can read {target?.fullName ?? 'the repository'} can read this issue. The customer's message is not copied, and the title starts as their subject: check it for personal details.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (issueOpen = false)}>Cancel</button>
		<button class="btn btn-primary" form="ticket-issue" disabled={busy || !title.trim()}>Create and link</button>
	{/snippet}
</Modal>

<Modal bind:open={setupOpen} title="Ticket form">
	<form id="ticket-form" class="flex flex-col gap-4" onsubmit={saveForm}>
		<div>
			<label class="field-label" for="f-name">Name customers see</label>
			<input id="f-name" class="input" required maxlength={TICKET_LIMITS.name} bind:value={fName} />
		</div>
		<div>
			<label class="field-label" for="f-intro">Introduction (optional)</label>
			<textarea id="f-intro" class="input h-auto! py-2" rows="4" maxlength="500" bind:value={fIntro}></textarea>
		</div>
		<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={fOpen} /> Take new tickets</label>
		<p class="text-xs text-muted">Anyone with the address can send a ticket. Everyone who can change this space can read all of its tickets, with the names and email addresses customers gave. Tickets are deleted {TICKET_KEEP_DAYS} days after they are closed.</p>
	</form>
	{#snippet footer()}
		<button class="btn btn-secondary" onclick={() => (setupOpen = false)}>Cancel</button>
		<button class="btn btn-primary" form="ticket-form" disabled={busy || !fName.trim()}>Save</button>
	{/snippet}
</Modal>
