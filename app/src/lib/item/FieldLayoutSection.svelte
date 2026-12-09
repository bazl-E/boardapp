<!-- "Field layout" section of the Fields settings page: per work type, which Details fields the item view shows and
     in which order (space config `fieldLayouts`). People can still pin any shown field to the top for themselves. -->
<script lang="ts">
	import type { SpaceConfig, SpaceDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { ArrowDown, ArrowUp } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { fieldLabel, layoutFor, moveField, orderedFields, type FieldId } from './fieldLayout';

	let { space, admin, typeNames }: { space: SpaceDetail; admin: boolean; typeNames: string[] } = $props();
	const qc = useQueryClient();

	let type = $state('');
	let order = $state<FieldId[]>([]);
	let hidden = $state<FieldId[]>([]);
	let dirty = $state(false);
	let saving = $state(false);
	const current = $derived(type || typeNames[0] || '');
	function load(t: string) {
		const l = layoutFor(space.config, t);
		order = orderedFields(l);
		hidden = order.filter((f) => l?.hidden.includes(f));
		dirty = false;
	}
	let loadedFor = '';
	let loadedRev = -1;
	$effect(() => {
		if (current && (current !== loadedFor || (space.config.rev !== loadedRev && !dirty))) {
			loadedFor = current;
			loadedRev = space.config.rev;
			load(current);
		}
	});
	const hasLayout = $derived(!!layoutFor(space.config, current));

	function move(f: FieldId, dir: -1 | 1) {
		order = moveField(order, f, dir);
		dirty = true;
	}
	function toggle(f: FieldId) {
		hidden = hidden.includes(f) ? hidden.filter((x) => x !== f) : [...hidden, f];
		dirty = true;
	}
	async function write(next: SpaceConfig['fieldLayouts']) {
		saving = true;
		try {
			await api('PATCH /spaces/:sid/config', { params: { sid: space.id }, body: { rev: space.config.rev, patch: { fieldLayouts: next } } });
			dirty = false;
			await qc.invalidateQueries({ queryKey: qk.space(space.id) });
			return true;
		} catch (e) {
			toastError(e, 'Could not save the field layout');
			return false;
		} finally {
			saving = false;
		}
	}
	async function save() {
		const others = Object.fromEntries(Object.entries(space.config.fieldLayouts ?? {}).filter(([n]) => n.toLowerCase() !== current.toLowerCase()));
		if (await write({ ...others, [current]: { order: [...order], hidden: [...hidden] } })) toast(`Field layout for ${current} saved`, 'success');
	}
	async function reset() {
		const others = Object.fromEntries(Object.entries(space.config.fieldLayouts ?? {}).filter(([n]) => n.toLowerCase() !== current.toLowerCase()));
		if (await write(Object.keys(others).length ? others : undefined)) {
			load(current);
			toast(`${current} uses the default field layout`, 'success');
		}
	}
</script>

<section class="mt-8 max-w-2xl" aria-labelledby="fl-h">
	<h2 id="fl-h" class="mb-1 text-base font-semibold">Field layout</h2>
	<p class="mb-2 text-sm text-muted">Which fields the Details panel of a work item shows, and in which order, for each work type. Hidden fields keep their values.</p>
	<div class="mb-2 flex flex-wrap items-center gap-2">
		<label class="text-sm" for="fl-type">Work type</label>
		<select id="fl-type" class="input w-auto" value={current} onchange={(e) => (type = e.currentTarget.value)} disabled={dirty}>
			{#each typeNames as n (n)}<option value={n}>{n}</option>{/each}
		</select>
		{#if hasLayout}<span class="text-xs text-muted">Custom layout</span>{:else}<span class="text-xs text-muted">Default layout</span>{/if}
	</div>
	<ol class="mb-3 divide-y divide-line rounded-md border border-line" aria-label={`Fields for ${current}`}>
		{#each order as f, i (f)}
			<li class="flex min-h-9 items-center gap-2 px-3 py-1 text-sm">
				<label class="flex min-w-0 flex-1 items-center gap-2">
					<input type="checkbox" checked={!hidden.includes(f)} disabled={!admin} onchange={() => toggle(f)} aria-label={`Show ${fieldLabel(f)}`} />
					<span class={hidden.includes(f) ? 'text-muted line-through' : ''}>{fieldLabel(f)}</span>
				</label>
				{#if admin}
					<button class="icon-btn size-7" aria-label={`Move ${fieldLabel(f)} up`} disabled={i === 0} onclick={() => move(f, -1)}><ArrowUp size={14} /></button>
					<button class="icon-btn size-7" aria-label={`Move ${fieldLabel(f)} down`} disabled={i === order.length - 1} onclick={() => move(f, 1)}><ArrowDown size={14} /></button>
				{/if}
			</li>
		{/each}
	</ol>
	{#if admin}
		<div class="flex flex-wrap gap-2">
			<button class="btn btn-primary" disabled={!dirty || saving || !current} onclick={save}>{saving ? 'Saving…' : 'Save layout'}</button>
			{#if dirty}<button class="btn btn-subtle" onclick={() => load(current)}>Discard</button>{/if}
			{#if hasLayout && !dirty}<button class="btn btn-subtle" disabled={saving} onclick={reset}>Use the default layout</button>{/if}
		</div>
	{/if}
</section>
