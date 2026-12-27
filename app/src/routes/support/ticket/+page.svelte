<!-- A customer's own ticket. The secret is after the # of the address, which browsers never send to a server. -->
<script lang="ts">
	import { TICKET_LIMITS, type CustomerTicket } from '@boardapp/shared/tickets';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { page } from '$app/state';
	import { api, ApiRequestError } from '#lib/api.js';
	import { toast } from '#lib/toast.svelte.js';
	import Conversation from '#lib/tickets/Conversation.svelte';
	import { Copy } from '@lucide/svelte';

	const qc = useQueryClient();
	const token = $derived(page.url.hash.slice(1));
	const valid = $derived(/^[\w-]{43}$/.test(token));
	const key = $derived(['supportTicket', token]);
	const ticket = createQuery(() => ({ queryKey: key, queryFn: () => api('POST /support/ticket', { params: {}, body: { token } }), enabled: valid, refetchInterval: 60_000 }));
	const missing = $derived(!valid || (ticket.error instanceof ApiRequestError && ticket.error.status === 404));

	let text = $state('');
	let busy = $state(false);
	let error = $state('');

	async function send(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			qc.setQueryData<CustomerTicket>(key, await api('POST /support/ticket/messages', { params: {}, body: { token, text } }));
			text = '';
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}
	async function copy() {
		try {
			await navigator.clipboard.writeText(location.href);
			toast('Link copied');
		} catch {
			toast('Copy the address of this page from your browser');
		}
	}
</script>

<svelte:head><title>{ticket.data?.subject ?? 'Your ticket'}</title></svelte:head>

{#if missing}
	<h1 class="mb-2 text-xl">This link does not open a ticket</h1>
	<p class="text-muted">Check that you copied the whole address. The ticket may also have been deleted.</p>
{:else if ticket.isPending}
	<div class="skeleton h-40"></div>
{:else if !ticket.data}
	<p class="mb-2">Could not load the ticket. {ticket.error?.message}</p>
	<button class="btn btn-secondary" onclick={() => ticket.refetch()}>Try again</button>
{:else}
	{@const t = ticket.data}
	<p class="text-sm text-muted">{t.team} · {t.state === 'closed' ? 'Closed' : 'Open'}</p>
	<h1 class="mb-4 text-xl break-words">{t.subject}</h1>
	<div class="mb-6 flex items-center gap-3 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text max-sm:flex-col max-sm:items-start">
		<p class="flex-1">Keep the link to this page. It is the only way back to this ticket, and anyone who has it can read and write here.</p>
		<button class="btn btn-secondary shrink-0" onclick={copy}><Copy size={14} /> Copy link</button>
	</div>
	<Conversation messages={t.messages.map((m) => ({ who: m.from === 'team' ? t.team : 'You', own: m.from === 'customer', text: m.text, at: m.at }))} />
	<form class="mt-6" onsubmit={send}>
		<label class="field-label" for="t-reply">{t.state === 'closed' ? 'Write again to reopen this ticket' : 'Add a message'}</label>
		<textarea id="t-reply" class="input h-auto! py-2" rows="4" required maxlength={TICKET_LIMITS.text} bind:value={text}></textarea>
		{#if error}<p role="alert" class="mt-2 rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text">{error}</p>{/if}
		<button class="btn btn-primary mt-3" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
	</form>
{/if}
