<!-- Tabs between the space settings screens (board, priorities, labels). -->
<script lang="ts">
	import { page } from '$app/state';

	let { spaceKey }: { spaceKey: string } = $props();
	const tabs = $derived([
		{ href: `/s/${spaceKey}/settings/details`, label: 'Details' },
		{ href: `/s/${spaceKey}/settings/board`, label: 'Board' },
		{ href: `/s/${spaceKey}/settings/priorities`, label: 'Priorities' },
		{ href: `/s/${spaceKey}/settings/labels`, label: 'Labels' },
		{ href: `/s/${spaceKey}/settings/workflow`, label: 'Workflow' },
		{ href: `/s/${spaceKey}/settings/fields`, label: 'Fields' },
		{ href: `/s/${spaceKey}/settings/automation`, label: 'Automation' },
		{ href: `/s/${spaceKey}/settings/import`, label: 'Import' }
	]);
</script>

<nav class="mt-2 mb-3 flex gap-1 border-b border-line" aria-label="Space settings">
	{#each tabs as t (t.href)}
		<a
			href={t.href}
			class="-mb-px border-b-2 px-3 py-1.5 text-sm {page.url.pathname === t.href ? 'border-link font-semibold text-link' : 'border-transparent text-muted hover:text-fg'}"
			aria-current={page.url.pathname === t.href ? 'page' : undefined}>{t.label}</a
		>
	{/each}
</nav>
