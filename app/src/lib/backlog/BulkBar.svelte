<!-- Bulk actions for selected items (backlog and list): move to sprint, priority, assign. Runs through /batch with progress. -->
<script lang="ts">
	import type { BatchOp, Item, SpaceDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import type { SvelteSet } from 'svelte/reactivity';
	import { runBatch, type BatchProgress } from '$lib/batch';
	import { qk } from '$lib/queries';
	import { toast, toastError } from '$lib/toast.svelte';
	import { X } from '@lucide/svelte';

	let { sid, space, selected, people }: { sid: string; space: SpaceDetail; selected: SvelteSet<string>; people: Item['assignees'] } = $props();
	const qc = useQueryClient();
	const sprints = $derived(
		space.sprints
			.filter((s) => s.state !== 'closed')
			.sort((a, b) => (a.state === 'active' ? -1 : b.state === 'active' ? 1 : a.startDate.localeCompare(b.startDate)))
	);

	let progress = $state<BatchProgress | null>(null);
	async function bulk(make: (id: string) => BatchOp, label: string) {
		if (!selected.size) return;
		const ids = [...selected];
		try {
			const res = await runBatch(sid, ids.map(make), (p) => (progress = p));
			// The server sends the changed items back: merge them (keeping list positions) and skip the refetch.
			if (res.complete && res.items.length) {
				const byId = new Map(res.items.map((i) => [i.id, i]));
				qc.setQueryData<Item[]>(qk.items(sid), (list) => list?.map((x) => { const n = byId.get(x.id); return n ? { ...n, position: x.position } : x; }));
			} else await qc.invalidateQueries({ queryKey: qk.items(sid) });
			toast(res.failed ? `${label}: ${ids.length - res.failed} done, ${res.failed} failed` : `${label}: ${ids.length} items updated`, res.failed ? 'error' : 'success');
			selected.clear();
		} catch (e) {
			toastError(e, label);
			qc.invalidateQueries({ queryKey: qk.items(sid) });
		} finally {
			progress = null;
		}
	}
</script>

{#if selected.size > 0}
	<div class="z-sticky fixed bottom-4 left-1/2 flex max-w-[calc(100vw-32px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-md bg-inverse-bg px-3 py-2 text-inverse-text shadow-overlay" role="toolbar" aria-label="Bulk actions">
		<span class="text-sm font-semibold">{selected.size} selected</span>
		{#if progress}
			<span class="flex items-center gap-2 text-sm" aria-live="polite">
				<span class="h-1.5 w-32 overflow-hidden rounded-pill bg-inverse-muted/40"><span class="block h-full bg-accent" style="width:{(progress.done / Math.max(1, progress.total)) * 100}%"></span></span>
				{progress.waiting ? `Slowing down, ${progress.waiting} s…` : `${progress.done} of ${progress.total}`}
			</span>
		{:else}
			<select class="h-7 rounded-sm bg-raised px-1 text-sm text-fg" aria-label="Move to sprint" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'field', itemId: id, write: { field: 'sprint', value: v === 'backlog' ? null : v } }), 'Move'); }}>
				<option value="">Move to…</option>
				{#each sprints as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
				<option value="backlog">Backlog</option>
			</select>
			<select class="h-7 rounded-sm bg-raised px-1 text-sm text-fg" aria-label="Set priority" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'field', itemId: id, write: { field: 'priority', value: v } }), 'Priority'); }}>
				<option value="">Priority…</option>
				{#each space.priorities as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>
			<select class="h-7 rounded-sm bg-raised px-1 text-sm text-fg" aria-label="Assign" value="" onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) bulk((id) => ({ op: 'assignees', itemId: id, add: [v], remove: [] }), 'Assign'); }}>
				<option value="">Assign…</option>
				{#each people as u (u.login)}<option value={u.login}>{u.name ?? u.login}</option>{/each}
			</select>
			<button class="rounded-sm p-1 text-inverse-muted hover:text-inverse-text" aria-label="Clear selection" onclick={() => selected.clear()}><X size={16} /></button>
		{/if}
	</div>
{/if}
