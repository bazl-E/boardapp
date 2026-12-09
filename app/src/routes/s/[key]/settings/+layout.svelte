<!-- Space settings shell: a left settings navigation (a scrolling tab strip on phones) beside the page. -->
<script lang="ts">
	import { page } from '$app/state';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { Bell, Columns3, FileUp, Flag, Info, ListChecks, Tag, Workflow, Zap } from '@lucide/svelte';

	let { children } = $props();
	const ctx = getSpaceCtx();
	const links = $derived(
		[
			['details', 'Details', Info],
			['board', 'Board', Columns3],
			['workflow', 'Workflow', Workflow],
			['priorities', 'Priorities', Flag],
			['labels', 'Labels', Tag],
			['fields', 'Fields', ListChecks],
			['automation', 'Automation', Zap],
			['notifications', 'Notifications', Bell],
			['import', 'Import', FileUp]
		].map(([id, label, I]) => ({ href: `/s/${ctx.key}/settings/${id}`, label: label as string, I: I as typeof Info }))
	);
</script>

<div class="flex min-h-0 flex-1 max-md:flex-col">
	<nav aria-label="Space settings" class="settings-nav shrink-0 border-line md:w-56 md:overflow-y-auto md:border-r md:px-3 md:py-4 max-md:overflow-x-auto max-md:border-b max-md:px-2">
		<p class="mb-2 px-2 text-xs font-semibold text-muted uppercase max-md:hidden">Space settings</p>
		<ul class="flex md:flex-col md:gap-0.5 max-md:gap-1 max-md:whitespace-nowrap">
			{#each links as l (l.href)}
				{@const cur = page.url.pathname === l.href}
				<li>
					<a
						href={l.href}
						aria-current={cur ? 'page' : undefined}
						class="flex items-center gap-2 text-sm md:h-8 md:rounded-sm md:px-2 max-md:min-h-10 max-md:border-b-2 max-md:px-3 {cur
							? 'font-semibold text-link md:bg-selected max-md:border-accent'
							: 'text-muted hover:text-fg md:hover:bg-hover max-md:border-transparent'}"
					>
						<l.I size={16} class="shrink-0 max-md:hidden" aria-hidden="true" />{l.label}
					</a>
				</li>
			{/each}
		</ul>
	</nav>
	<div class="settings-main flex min-h-0 min-w-0 flex-1 flex-col">
		{@render children()}
	</div>
</div>

<style>
	/* Settings pages read best in a measured column; the board columns editor opts out with .settings-wide. */
	.settings-main > :global(div:first-child > *:not(.settings-wide)) {
		max-width: 60rem;
	}
</style>
