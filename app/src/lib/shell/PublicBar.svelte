<!-- The top bar of pages people can open signed out (repository boards): the logo and a sign-in button that comes back here. -->
<script lang="ts">
	import { page } from '$app/state';
	import { repoSignIn } from '#lib/repo/board.js';
	import { LogIn } from '@lucide/svelte';
</script>

<header class="h-topbar z-topbar flex shrink-0 items-center gap-2 border-b border-line bg-canvas px-3">
	<a href="/" class="flex items-center gap-2 rounded-sm px-1 text-md font-semibold" aria-label="boardapp home">
		<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" class="text-accent">
			<rect x="1" y="1" width="6" height="20" rx="2" fill="currentColor" />
			<rect x="8.5" y="1" width="6" height="13" rx="2" fill="currentColor" opacity=".7" />
			<rect x="16" y="1" width="5" height="8" rx="2" fill="currentColor" opacity=".45" />
		</svg>
		<span>boardapp</span>
	</a>
	<span class="flex-1"></span>
	<a class="btn btn-primary" href={repoSignIn(page.url.pathname + page.url.search)} data-sveltekit-reload><LogIn size={16} /><span>Sign in<span class="max-sm:hidden"> with GitHub</span></span></a>
</header>
