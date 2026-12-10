<!-- "Field layout" section of the Fields settings page: per work type, which Details fields the item view shows and
     in which order, which are Required (checked on create and before a move to a done status), which hide while
     empty, and which show in the main column under the description (space config `fieldLayouts`). People can still
     pin any shown field to the top for themselves. -->
<script lang="ts">
	import type { SpaceConfig, SpaceDetail } from '@boardapp/shared';
	import { cleanRules, isRequirable } from '@boardapp/shared/fieldRules';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { ArrowDown, ArrowUp } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import { DETAIL_FIELDS, fieldLabel, layoutFor, moveField, orderedFields, type FieldId } from './fieldLayout';

	let { space, admin, typeNames }: { space: SpaceDetail; admin: boolean; typeNames: string[] } = $props();
	const qc = useQueryClient();

	let type = $state('');
	let order = $state<FieldId[]>([]);
	let hidden = $state<FieldId[]>([]);
	let required = $state<string[]>([]);
	let hideEmpty = $state<FieldId[]>([]);
	let main = $state<FieldId[]>([]);
	let dirty = $state(false);
	let saving = $state(false);
	const current = $derived(type || typeNames[0] || '');
	function load(t: string) {
		const l = layoutFor(space.config, t);
		order = orderedFields(l);
		hidden = order.filter((f) => l?.hidden.includes(f));
		required = [...(l?.required ?? [])];
		hideEmpty = order.filter((f) => l?.hideEmpty?.includes(f));
		main = order.filter((f) => l?.main?.includes(f));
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
	const flip = <T,>(list: T[], f: T) => (list.includes(f) ? list.filter((x) => x !== f) : [...list, f]);
	function toggle(f: FieldId) {
		hidden = flip(hidden, f);
		dirty = true;
	}
	function toggleRequired(f: string) {
		required = flip(required, f);
		dirty = true;
	}
	function toggleHideEmpty(f: FieldId) {
		hideEmpty = flip(hideEmpty, f);
		dirty = true;
	}
	function toggleMain(f: FieldId) {
		main = flip(main, f);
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
	const others = () => Object.fromEntries(Object.entries(space.config.fieldLayouts ?? {}).filter(([n]) => n.toLowerCase() !== current.toLowerCase()));
	async function save() {
		const rules = cleanRules({ order: [...order], hidden: [...hidden], required, hideEmpty, main }, DETAIL_FIELDS.map((f) => f.id));
		if (await write({ ...others(), [current]: rules })) toast(`Field layout for ${current} saved`, 'success');
	}
	async function reset() {
		const rest = others();
		// An empty map, not undefined: a JSON patch leaves out undefined keys, which would keep the old layouts.
		if (await write(rest)) {
			load(current);
			toast(`${current} uses the default field layout`, 'success');
		}
	}
</script>

<section class="mt-8 max-w-2xl" aria-labelledby="fl-h">
	<h2 id="fl-h" class="mb-1 text-base font-semibold">Field layout</h2>
	<p class="mb-2 text-sm text-muted">
		For each work type: which fields the Details panel shows and in which order, which are required, which hide while they are empty, and which show in the main column under the description. Hidden fields keep their values.
		Required fields must be filled in when an item is created and before it moves to a done status.
	</p>
	<div class="mb-2 flex flex-wrap items-center gap-2">
		<label class="text-sm" for="fl-type">Work type</label>
		<select id="fl-type" class="input w-auto" value={current} onchange={(e) => (type = e.currentTarget.value)} disabled={dirty}>
			{#each typeNames as n (n)}<option value={n}>{n}</option>{/each}
		</select>
		{#if hasLayout}<span class="text-xs text-muted">Custom layout</span>{:else}<span class="text-xs text-muted">Default layout</span>{/if}
	</div>
	<label class="mb-2 flex items-center gap-2 text-sm">
		<input type="checkbox" checked={required.includes('description')} disabled={!admin} onchange={() => toggleRequired('description')} />
		Description is required
	</label>
	<ol class="mb-3 divide-y divide-line rounded-md border border-line" aria-label={`Fields for ${current}`}>
		{#each order as f, i (f)}
			{@const name = fieldLabel(f)}
			<li class="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-sm" data-layout-field={f}>
				<label class="flex min-w-40 flex-1 items-center gap-2">
					<input type="checkbox" checked={!hidden.includes(f)} disabled={!admin} onchange={() => toggle(f)} aria-label={`Show ${name}`} />
					<span class={hidden.includes(f) ? 'text-muted line-through' : ''}>{name}</span>
				</label>
				{#if !hidden.includes(f)}
					<span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
						{#if isRequirable(f)}
							<label class="flex items-center gap-1"><input type="checkbox" checked={required.includes(f)} disabled={!admin} onchange={() => toggleRequired(f)} aria-label={`${name} is required`} />Required</label>
						{/if}
						<label class="flex items-center gap-1"><input type="checkbox" checked={hideEmpty.includes(f)} disabled={!admin} onchange={() => toggleHideEmpty(f)} aria-label={`Hide ${name} when empty`} />Hide when empty</label>
						<label class="flex items-center gap-1"><input type="checkbox" checked={main.includes(f)} disabled={!admin} onchange={() => toggleMain(f)} aria-label={`${name} in the main column`} />Main column</label>
					</span>
				{/if}
				{#if admin}
					<span class="ml-auto flex">
						<button class="icon-btn size-7" aria-label={`Move ${name} up`} disabled={i === 0} onclick={() => move(f, -1)}><ArrowUp size={14} /></button>
						<button class="icon-btn size-7" aria-label={`Move ${name} down`} disabled={i === order.length - 1} onclick={() => move(f, 1)}><ArrowDown size={14} /></button>
					</span>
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
