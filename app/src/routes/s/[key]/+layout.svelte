<!-- App shell for a space: top bar + space sidebar -->
<script lang="ts">
	import { page } from '$app/state';

	let { children } = $props();
	const key = $derived(page.params.key ?? '');
	const nav = $derived([
		{ href: `/s/${key}/backlog`, label: 'Backlog' },
		{ href: `/s/${key}/board`, label: 'Board' },
		{ href: `/s/${key}/settings/board`, label: 'Board settings' }
	]);
</script>

<div class="flex min-h-screen flex-col">
	<header class="h-topbar z-topbar sticky top-0 flex items-center gap-4 border-b border-line bg-surface px-4">
		<a href="/spaces" class="text-md">boardapp</a>
		<nav class="flex gap-3 text-sm text-muted">
			<a href="/spaces">Spaces</a>
			<a href="/search">Search</a>
		</nav>
	</header>
	<div class="flex flex-1">
		<aside class="w-sidebar z-sidebar shrink-0 border-r border-line bg-sunken p-3">
			<div class="mb-3 text-sm text-muted">{key}</div>
			<ul class="flex flex-col gap-1 text-base">
				{#each nav as item (item.href)}
					<li>
						<a
							href={item.href}
							class="block rounded-sm px-2 py-1 hover:bg-hover"
							class:bg-selected={page.url.pathname === item.href}
						>{item.label}</a>
					</li>
				{/each}
			</ul>
		</aside>
		<main class="min-w-0 flex-1 p-4">
			{@render children()}
		</main>
	</div>
</div>
