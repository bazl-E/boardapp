<!-- /s/KEY opens the space on its default tab (Space settings > Details > Tabs), the board unless an admin chose another. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { defaultTab } from '#lib/settings/tabs.js';

	const ctx = getSpaceCtx();
	$effect(() => {
		if (ctx.space) goto(`/s/${ctx.key}/${defaultTab(ctx.space.config)}`, { replace: true });
	});
</script>

<div class="p-6" aria-busy="true"><div class="skeleton h-7 w-48"></div></div>
