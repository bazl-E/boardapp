<!-- Who else has this item open: a heartbeat every 20 seconds through the space's room (PUT /items/:iid/presence). -->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { api } from '#lib/api.js';
	import Avatar from '#lib/ui/Avatar.svelte';

	let { sid, iid, me }: { sid: string; iid: string; me: string } = $props();
	let viewers = $state<User[]>([]);
	const others = $derived(viewers.filter((v) => v.login !== me));

	$effect(() => {
		const item = iid;
		let stopped = false;
		const beat = async () => {
			if (document.visibilityState !== 'visible') return;
			try {
				const r = await api('PUT /items/:iid/presence', { params: { iid: item }, body: { sid } });
				if (!stopped) viewers = r.viewers;
			} catch {
				/* presence is best effort */
			}
		};
		beat();
		const t = setInterval(beat, 20_000);
		return () => {
			stopped = true;
			clearInterval(t);
			viewers = [];
			api('PUT /items/:iid/presence', { params: { iid: item }, body: { sid, leave: true } }).catch(() => {});
		};
	});
</script>

{#if others.length}
	<div class="flex items-center gap-1" role="group" aria-label={`Also viewing: ${others.map((o) => o.name ?? o.login).join(', ')}`}>
		<span class="text-xs whitespace-nowrap text-muted max-xl:hidden">Viewing now</span>
		{#each others.slice(0, 5) as v (v.login)}
			<span title={v.name ?? v.login}><Avatar user={v} size={20} ring /></span>
		{/each}
		{#if others.length > 5}<span class="text-xs text-muted">+{others.length - 5}</span>{/if}
	</div>
{/if}
