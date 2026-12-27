<!-- S01: sign in -->
<script lang="ts">
	import { createQuery } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { api, ApiRequestError, MOCK, signInUrl } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { LogIn } from '@lucide/svelte';
	import { safeNext as toSafeNext, signInError } from '#lib/safeNext.js';

	const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
	const safeNext = typeof location !== 'undefined' ? toSafeNext(params.get('next'), location.origin) : '/spaces';
	const error = signInError(params.get('error'));
	const deleted = params.get('deleted') === '1';
	const me = createQuery(() => ({
		queryKey: qk.me,
		queryFn: () => api('GET /me'),
		retry: (n: number, e: unknown) => !(e instanceof ApiRequestError && e.status === 401) && n < 2
	}));
	const options = createQuery(() => ({ queryKey: ['authOptions'], queryFn: () => api('GET /auth/options'), staleTime: Infinity }));
	$effect(() => {
		// SvelteKit 3: goto rejects a path that matches no route, so fall back to the spaces list.
		if (me.data) goto(safeNext, { replace: true }).catch(() => goto('/spaces', { replace: true }));
	});
</script>

<svelte:head><title>Sign in · boardapp</title></svelte:head>

<main class="flex min-h-dvh items-center justify-center bg-surface p-4">
	<div class="w-full max-w-md rounded-lg bg-raised p-8 shadow-raised max-sm:p-5">
		<div class="mb-6 flex items-center gap-2 text-lg">
			<svg width="26" height="26" viewBox="0 0 22 22" aria-hidden="true" class="text-accent">
				<rect x="1" y="1" width="6" height="20" rx="2" fill="currentColor" />
				<rect x="8.5" y="1" width="6" height="13" rx="2" fill="currentColor" opacity=".7" />
				<rect x="16" y="1" width="5" height="8" rx="2" fill="currentColor" opacity=".45" />
			</svg>
			boardapp
		</div>
		<h1 class="mb-2 text-xl">Plan your work on GitHub</h1>
		<p class="mb-6 text-muted">Boards, backlogs and sprints for the issues you already have. Sign in with your GitHub account to start.</p>
		{#if deleted}<p class="mb-4 rounded-sm bg-success-subtle p-2 text-sm text-success-text" role="status">Your boardapp account is deleted. Your work is still on GitHub.</p>{/if}
		{#if error}<p class="mb-4 rounded-sm bg-danger-subtle p-2 text-sm text-danger-text" role="alert">{error}</p>{/if}
		{#if me.isPending}
			<div class="skeleton h-10 w-full"></div>
		{:else}
			<a class="btn btn-primary h-10 w-full text-md" href={signInUrl(safeNext)} data-sveltekit-reload>
				<LogIn size={18} /> Continue with GitHub
			</a>
			{#if options.data?.chooseRepos}
				<a class="btn btn-secondary mt-3 h-10 w-full text-md" href={signInUrl(safeNext, true)} data-sveltekit-reload>Choose which repositories</a>
				<p class="mt-2 text-sm text-muted">
					With the second button, GitHub gives boardapp only the repositories you pick, and what is public. It works for repository boards and for spaces
					in an organisation. Spaces in a personal account need the first button.
				</p>
			{/if}
		{/if}
		<details class="mt-6 text-sm text-muted">
			<summary class="cursor-pointer text-fg">What access does this ask for?</summary>
			<ul class="mt-2 list-disc space-y-1 pl-5">
				<li><strong>Repositories</strong>: to read and write issues, labels and milestones. GitHub's permission covers all your repositories; boardapp uses the ones you open or link to a space.</li>
				<li><strong>Projects</strong>: each space is a GitHub Project, which holds status, priority, sprints and points.</li>
				<li><strong>Organisations (read only)</strong>: to list the organisations you can create spaces in.</li>
			</ul>
			<p class="mt-2">Your work stays in GitHub. We keep only your session and your notification settings.</p>
		</details>
		{#if MOCK}<p class="mt-4 rounded-sm bg-info-subtle p-2 text-sm text-info-text">Mock mode: sign-in is simulated and all data lives in this tab.</p>{/if}
	</div>
</main>
