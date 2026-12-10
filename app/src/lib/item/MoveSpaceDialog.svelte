<!-- Move one work item to another space (row 191): pick the space and repository, then the status and work type
     it gets there. Runs the bulk move's transfer op: GitHub transfers the issue when the repository differs, it is
     added to the target space's Project and removed from this one. -->
<script lang="ts">
	import type { Item, Space, SpaceDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import Modal from '#lib/ui/Modal.svelte';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { writableRepos } from '#lib/backlog/bulk.js';
	import { mapStatus, mapType, moveOp } from './moveSpace';

	let { open = $bindable(false), sid, space, item, ondone }: { open?: boolean; sid: string; space: SpaceDetail; item: Item; ondone: () => void } = $props();

	const qc = useQueryClient();
	let spaces = $state<Space[]>([]);
	let toSid = $state('');
	let target = $state<SpaceDetail | undefined>();
	let types = $state<{ name: string; level?: number }[]>([]);
	let loading = $state(false);
	let busy = $state(false);
	let repo = $state('');
	let status = $state('');
	let type = $state('');
	const repos = $derived(writableRepos(target));

	$effect(() => {
		if (!open) return;
		toSid = repo = status = type = '';
		target = undefined;
		qc.fetchQuery({ queryKey: qk.spaces, queryFn: () => api('GET /spaces'), staleTime: 0 })
			.then((r) => (spaces = r.spaces.filter((x) => x.id !== sid)))
			.catch((e) => toastError(e, 'Could not load your spaces'));
	});

	async function pick(id: string) {
		toSid = id;
		target = undefined;
		repo = status = type = '';
		if (!id) return;
		loading = true;
		try {
			const [d, wt] = await Promise.all([
				qc.fetchQuery({ queryKey: qk.space(id), queryFn: () => api('GET /spaces/:sid', { params: { sid: id } }), staleTime: 60_000 }),
				qc.fetchQuery({ queryKey: qk.workTypes(id), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid: id } }), staleTime: 60_000 }).catch(() => ({ workTypes: [] }))
			]);
			if (toSid !== id) return;
			target = d;
			types = wt.workTypes;
			repo = repos[0]?.id ?? writableRepos(d)[0]?.id ?? '';
			const first = d.config.boards[0]?.columns[0]?.statuses[0] ?? null;
			status = mapStatus(space.statuses.find((s) => s.id === item.statusId), d.statuses, first) ?? '';
			const lv = (t: string) => (space.config.workTypes.levels as Record<string, number>)[t];
			type = mapType(item.type, types, lv) ?? '';
		} catch (e) {
			toastError(e, 'Could not open that space');
		} finally {
			loading = false;
		}
	}

	async function move() {
		const t = target;
		const r = repos.find((x) => x.id === repo);
		if (!t || !r || busy) return;
		const ok = await confirmDialog({
			title: `Move ${item.key} to ${t.name}?`,
			message: `${item.key} moves to ${t.name} (${r.fullName}). It gets a new key there, keeps its comments, and loses its sprint, priority and points.`,
			confirmLabel: 'Move item'
		});
		if (!ok) return;
		busy = true;
		try {
			const out = await api('POST /batch', { body: { sid, ops: [moveOp(item.id, t.id, r.id, status || null, type || null, item.type)] } });
			const res = out.results[0];
			if (!res?.ok) throw new Error(res?.error ?? 'The move failed');
			qc.setQueryData<Item[]>(qk.items(sid), (old) => old?.filter((x) => x.id !== item.id));
			qc.invalidateQueries({ queryKey: qk.items(t.id) });
			open = false;
			toast(`${item.key} moved to ${t.key}`, 'success');
			ondone();
		} catch (e) {
			toastError(e, 'Could not move the item');
		} finally {
			busy = false;
		}
	}
</script>

<Modal bind:open title={`Move ${item.key} to another space`} width="max-w-lg">
	<div class="flex flex-col gap-3" data-testid="move-item-space">
		<label class="flex flex-col gap-1 text-sm">
			Space
			<select class="input" value={toSid} onchange={(e) => pick(e.currentTarget.value)}>
				<option value="">Pick a space</option>
				{#each spaces as sp (sp.id)}<option value={sp.id}>{sp.name} ({sp.key})</option>{/each}
			</select>
		</label>
		{#if !spaces.length}
			<p class="text-sm text-muted">You have no other spaces to move items to.</p>
		{:else if loading}
			<p class="text-sm text-muted" aria-live="polite">Checking that space…</p>
		{:else if target && !repos.length}
			<p class="text-sm text-danger-text" role="alert">You cannot add items to {target.name}: you need write access to the space and one of its repositories.</p>
		{:else if target}
			<label class="flex flex-col gap-1 text-sm">
				Repository
				<select class="input" bind:value={repo}>
					{#each repos as r (r.id)}<option value={r.id}>{r.fullName}</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-1 text-sm">
				Status in {target.key}
				<select class="input" bind:value={status}>
					{#each target.statuses as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
			</label>
			{#if types.length}
				<label class="flex flex-col gap-1 text-sm">
					Work type in {target.key}
					<select class="input" bind:value={type}>
						{#each types as t (t.name)}<option value={t.name}>{t.name}</option>{/each}
					</select>
				</label>
			{/if}
		{/if}
	</div>
	{#snippet footer()}
		<button class="btn btn-primary" disabled={!target || !repo || busy} onclick={move}>{busy ? 'Moving…' : 'Move'}</button>
		<button class="btn btn-subtle" onclick={() => (open = false)}>Cancel</button>
	{/snippet}
</Modal>
