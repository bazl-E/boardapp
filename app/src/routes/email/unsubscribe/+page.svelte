<!-- Opened from an email's "Stop these emails" link. Works signed out; a button (not the page load) unsubscribes, so link scanners do not. -->
<script lang="ts">
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { errorText } from '#lib/toast.svelte.js';

	let phase = $state<'ask' | 'working' | 'done' | 'failed'>('ask');
	let scope = $state('');
	let error = $state('');

	const what = (s: string) => (s === 'all' ? 'all boardapp emails' : s === 'digest' ? 'the daily digest' : 'this filter subscription');

	async function go() {
		phase = 'working';
		try {
			scope = (await api('POST /email/unsubscribe', { body: { token: page.url.searchParams.get('token') ?? '' } })).scope;
			phase = 'done';
		} catch (e) {
			error = errorText(e);
			phase = 'failed';
		}
	}
</script>

<svelte:head><title>Stop emails · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-md p-6 max-sm:p-4">
	<h1 class="mb-3 text-xl">Stop these emails</h1>
	<div aria-live="polite">
		{#if phase === 'ask' || phase === 'working'}
			<p class="mb-4 text-muted">You will stop getting the emails this link came from. The inbox in the app is not affected.</p>
			<button class="btn btn-primary" onclick={go} disabled={phase === 'working'}>{phase === 'working' ? 'Working…' : 'Unsubscribe'}</button>
		{:else if phase === 'done'}
			<p data-testid="unsubscribed">Done. You will no longer get {what(scope)}.</p>
			<p class="mt-4"><a class="text-link" href="/settings/notifications">Email settings</a></p>
		{:else}
			<p class="text-danger-text">{error}</p>
			<p class="mt-4">You can always turn emails off in your <a class="text-link" href="/settings/notifications">email settings</a>.</p>
		{/if}
	</div>
</main>
