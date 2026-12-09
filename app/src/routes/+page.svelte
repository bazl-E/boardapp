<!-- S01: sign in -->
<script lang="ts">
	const next = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('next') ?? '/spaces' : '/spaces';
</script>

<main class="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 p-6">
	<h1 class="text-xl">Sign in</h1>
	<a class="rounded-md bg-accent px-4 py-2 text-on-accent hover:bg-accent-hover" href={`/api/auth/login?next=${encodeURIComponent(next)}`}>
		Continue with GitHub
	</a>
</main>
