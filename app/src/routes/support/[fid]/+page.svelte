<!-- A team's ticket form. Works without an account. -->
<script lang="ts">
	import { TICKET_KEEP_DAYS, TICKET_LIMITS } from '@boardapp/shared/tickets';
	import { createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiRequestError } from '#lib/api.js';

	const fid = $derived(page.params.fid!);
	const form = createQuery(() => ({ queryKey: ['supportForm', fid], queryFn: () => api('GET /support/forms/:fid', { params: { fid } }) }));
	const missing = $derived(form.error instanceof ApiRequestError && form.error.status < 500 && form.error.status !== 429);

	let subject = $state('');
	let text = $state('');
	let name = $state('');
	let email = $state('');
	let website = $state('');
	let busy = $state(false);
	let error = $state('');

	async function send(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			const { token } = await api('POST /support/forms/:fid/tickets', { params: { fid }, body: { subject, text, name, email, website } });
			await goto(`/support/ticket#${token}`);
		} catch (err) {
			error = err instanceof ApiRequestError && err.status === 400 ? 'Check the subject, the message and the email address.' : (err as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{form.data?.name ?? 'Support'}</title></svelte:head>

{#if form.isPending}
	<div class="skeleton h-40"></div>
{:else if missing}
	<h1 class="mb-2 text-xl">This form is not open</h1>
	<p class="text-muted">Check the address, or ask the people who gave it to you.</p>
{:else if form.isError}
	<p class="mb-2">Could not load the form. {form.error.message}</p>
	<button class="btn btn-secondary" onclick={() => form.refetch()}>Try again</button>
{:else}
	<h1 class="mb-2 text-xl">{form.data.name}</h1>
	{#if form.data.intro}<p class="mb-6 whitespace-pre-wrap text-muted">{form.data.intro}</p>{/if}
	<form class="flex flex-col gap-4" onsubmit={send}>
		<div>
			<label class="field-label" for="t-subject">Subject</label>
			<input id="t-subject" class="input" required maxlength={TICKET_LIMITS.subject} bind:value={subject} />
		</div>
		<div>
			<label class="field-label" for="t-text">Message</label>
			<textarea id="t-text" class="input h-auto! py-2" rows="8" required maxlength={TICKET_LIMITS.text} bind:value={text}></textarea>
			<p class="mt-1 text-xs text-muted">Do not send passwords or card numbers.</p>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<label class="field-label" for="t-name">Name (optional)</label>
				<input id="t-name" class="input" autocomplete="name" maxlength={TICKET_LIMITS.name} bind:value={name} />
			</div>
			<div>
				<label class="field-label" for="t-email">Email (optional)</label>
				<input id="t-email" class="input" type="email" autocomplete="email" maxlength={TICKET_LIMITS.email} bind:value={email} />
			</div>
		</div>
		<!-- For bots only: people never see or reach this field. -->
		<div class="sr-only" aria-hidden="true">
			<label for="t-website">Leave this empty</label>
			<input id="t-website" tabindex="-1" autocomplete="off" bind:value={website} />
		</div>
		<p class="text-sm text-muted">Answers appear on a private page, not by email. You get its link after sending. The team that runs this form can read what you send. It is deleted {TICKET_KEEP_DAYS} days after the ticket is closed.</p>
		{#if error}<p role="alert" class="rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text">{error}</p>{/if}
		<div><button class="btn btn-primary" disabled={busy || !subject.trim() || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button></div>
	</form>
{/if}
