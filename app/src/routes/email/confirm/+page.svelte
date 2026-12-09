<!-- Opened from the confirmation email. Works signed out: the signed token is the proof. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { errorText } from '#lib/toast.svelte.js';

	let phase = $state<'working' | 'done' | 'failed'>('working');
	let address = $state('');
	let error = $state('');

	onMount(async () => {
		const token = page.url.searchParams.get('token') ?? '';
		try {
			address = (await api('POST /email/confirm', { body: { token } })).address;
			phase = 'done';
		} catch (e) {
			error = errorText(e);
			phase = 'failed';
		}
	});
</script>

<svelte:head><title>Confirm email · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-md p-6 max-sm:p-4">
	<h1 class="mb-3 text-xl">Confirm your email</h1>
	<div aria-live="polite">
		{#if phase === 'working'}
			<p class="text-muted">Confirming…</p>
		{:else if phase === 'done'}
			<p data-testid="email-confirmed">Thanks. Notifications can now go to <strong>{address}</strong>.</p>
			<p class="mt-4"><a class="text-link" href="/settings/notifications">Choose which emails you get</a></p>
		{:else}
			<p class="text-danger-text">{error}</p>
			<p class="mt-4"><a class="text-link" href="/settings/notifications">Go to your email settings</a> to send a new link.</p>
		{/if}
	</div>
</main>
