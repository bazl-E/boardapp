<!-- Account: who you are signed in as, what boardapp keeps about you, and deleting your boardapp account (DELETE /me). -->
<script lang="ts">
	import { useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { api, MOCK, mockSetSignedIn } from '#lib/api.js';
	import { ui } from '#lib/ui.svelte.js';
	import { toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';

	const qc = useQueryClient();
	let open = $state(false);
	let typed = $state('');
	let busy = $state(false);

	const login = $derived(ui.me?.user.login ?? '');
	const matches = $derived(!!login && typed.trim().toLowerCase() === login.toLowerCase());

	function start() {
		typed = '';
		open = true;
	}

	async function remove() {
		if (!matches || busy) return;
		busy = true;
		try {
			await api('DELETE /me', { body: { confirm: true } });
		} catch (e) {
			toastError(e, 'Could not delete your account');
			busy = false;
			return;
		}
		if (MOCK) mockSetSignedIn(false);
		qc.clear();
		goto('/?deleted=1');
	}
</script>

<svelte:head><title>Account · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-3xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">Account</h1>
	<p class="mb-6 text-muted">You sign in to boardapp with your GitHub account{login ? `, @${login}` : ''}.</p>

	<section class="mb-8" aria-labelledby="keeps-h">
		<h2 id="keeps-h" class="mb-2 text-md">What boardapp keeps about you</h2>
		<p class="mb-2">Your work lives in GitHub. The app itself keeps only what GitHub has no place for:</p>
		<ul class="ml-5 list-disc text-muted">
			<li>your sign-in sessions, with your GitHub token encrypted</li>
			<li>your notifications and notification settings, and your email address if you added one</li>
			<li>your saved filters, filter emails, stars, private dashboards and templates</li>
			<li>browser push subscriptions and connected AI assistants</li>
		</ul>
	</section>

	{#if ui.me?.access.chosenRepos}
		<section class="mb-8" aria-labelledby="repos-h">
			<h2 id="repos-h" class="mb-2 text-md">Repositories boardapp can reach</h2>
			<p class="mb-3">You signed in with chosen repositories: boardapp reaches only the ones you picked on GitHub, and what is public. Spaces in a personal account are not available this way.</p>
			{#if ui.me.access.installUrl}
				<a class="btn btn-secondary" href={ui.me.access.installUrl} target="_blank" rel="noreferrer">Choose repositories on GitHub</a>
			{/if}
		</section>
	{/if}

	<section class="rounded-md border border-danger p-4" aria-labelledby="delete-h">
		<h2 id="delete-h" class="mb-1 text-md">Delete your boardapp account</h2>
		<p class="mb-1">This deletes everything in the list above, signs you out everywhere, disconnects your AI assistants and removes boardapp's access to your GitHub account.</p>
		<p class="mb-3 text-muted">Your issues, comments, labels and Projects stay on GitHub, and spaces you created stay for the people who use them. You can sign in again later and start fresh.</p>
		<button class="btn btn-danger" type="button" onclick={start}>Delete my account</button>
	</section>
</main>

<Modal bind:open title="Delete your boardapp account?">
	<form
		onsubmit={(e) => {
			e.preventDefault();
			remove();
		}}
	>
		<p class="mb-3">This cannot be undone. Your saved filters, stars, dashboards, notifications and connected assistants are deleted. Nothing on GitHub is deleted.</p>
		<label class="mb-1 block font-semibold" for="confirm-login">Type your GitHub username, <span class="font-mono">{login}</span>, to confirm</label>
		<input id="confirm-login" class="input w-full" autocomplete="off" spellcheck="false" bind:value={typed} autofocus />
		<div class="mt-4 flex justify-end gap-2">
			<button class="btn btn-secondary" type="button" data-close onclick={() => (open = false)}>Cancel</button>
			<button class="btn btn-danger" type="submit" disabled={!matches || busy}>{busy ? 'Deleting...' : 'Delete my account'}</button>
		</div>
	</form>
</Modal>
