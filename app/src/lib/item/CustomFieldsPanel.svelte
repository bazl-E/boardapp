<!-- "More fields": GitHub Project custom fields the space did not create (text, number, date, single select,
     iteration), edited inline. Hidden when the Project has none. -->
<script lang="ts">
	import type { CustomField, Item, ItemDetail } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { ChevronDown } from '@lucide/svelte';
	import { api } from '#lib/api.js';
	import { qk, replaceItem } from '#lib/queries.js';
	import { toastError } from '#lib/toast.svelte.js';

	let { sid, item, canEdit, hide = [] }: { sid: string; item: Item; canEdit: boolean; hide?: string[] } = $props();

	const qc = useQueryClient();
	const fieldsQ = createQuery(() => ({ queryKey: ['custom-fields', sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }), staleTime: 300_000 }));
	const fields = $derived((fieldsQ.data?.fields ?? []).filter((f) => !hide.includes(f.name.toLowerCase())));
	let open = $state(true);

	const valueOf = (f: CustomField) => item.custom?.[f.id] ?? null;

	async function save(f: CustomField, raw: string) {
		const v = raw.trim();
		const before = valueOf(f);
		if ((before === null ? '' : String(before)) === v) return;
		try {
			const out = await api('PUT /items/:iid/custom/:fid', { params: { iid: item.id, fid: f.id }, body: { sid, value: v === '' ? null : f.dataType === 'NUMBER' ? Number(v) : v } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, out));
			qc.setQueryData<ItemDetail>(qk.item(item.id), (old) => (old ? { ...old, custom: out.custom } : old));
		} catch (e) {
			toastError(e, `Could not save ${f.name}`);
		}
	}
	const onKey = (e: KeyboardEvent) => {
		if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
	};
</script>

{#if fields.length}
	<aside class="rounded-md border border-line" aria-label="More fields">
		<h2>
			<button class="flex w-full items-center gap-1 px-3 py-2 text-left text-sm font-semibold" aria-expanded={open} onclick={() => (open = !open)}>
				More fields <span class="flex-1"></span><ChevronDown size={16} class={open ? '' : '-rotate-90'} />
			</button>
		</h2>
		{#if open}
			<div class="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 border-t border-line p-3">
				{#each fields as f (f.id)}
					{@const id = `cf-${item.id}-${f.id}`}
					{@const v = valueOf(f)}
					<label for={id} class="field-label pt-1.5 text-muted">{f.name}</label>
					{#if f.dataType === 'SINGLE_SELECT' || f.dataType === 'ITERATION'}
						<select {id} class="input h-7 text-sm" disabled={!canEdit} value={v ?? ''} onchange={(e) => save(f, e.currentTarget.value)}>
							<option value="">None</option>
							{#each f.dataType === 'SINGLE_SELECT' ? (f.options ?? []).map((o) => ({ id: o.id, name: o.name })) : (f.iterations ?? []).map((o) => ({ id: o.id, name: o.title })) as o (o.id)}
								<option value={o.id}>{o.name}</option>
							{/each}
						</select>
					{:else}
						<input
							{id}
							class="input h-7 text-sm"
							type={f.dataType === 'NUMBER' ? 'number' : f.dataType === 'DATE' ? 'date' : 'text'}
							step={f.dataType === 'NUMBER' ? 'any' : undefined}
							placeholder="None"
							disabled={!canEdit}
							value={v ?? ''}
							onkeydown={onKey}
							onchange={(e) => save(f, e.currentTarget.value)}
						/>
					{/if}
				{/each}
			</div>
		{/if}
	</aside>
{/if}
