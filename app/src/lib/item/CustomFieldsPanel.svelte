<!-- "More fields": GitHub Project custom fields the space did not create (text, number, date, single select,
     iteration) and the kinds of our own stored in them (paragraph, checkbox, URL, people, labels, formula,
     dependent dropdown, time stamp), edited inline. Formulas are computed here and read only. Hidden when the
     Project has none. -->
<script lang="ts">
	import type { CustomField, Item, ItemDetail, User } from '@boardapp/shared';
	import { evalFormula, formulaInputs, joinCascade, parseFormula, splitCascade, splitList } from '@boardapp/shared/fieldKinds';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { ChevronDown, ExternalLink, X } from '@lucide/svelte';
	import { fold } from '#lib/ui/motion.js';
	import { api } from '#lib/api.js';
	import { qk, replaceItem } from '#lib/queries.js';
	import { toastError } from '#lib/toast.svelte.js';
	import { fromLocalInput, toLocalInput } from './fieldKindsView';

	let { sid, item, canEdit, hide = [], members = [] }: { sid: string; item: Item; canEdit: boolean; hide?: string[]; members?: User[] } = $props();

	const qc = useQueryClient();
	const fieldsQ = createQuery(() => ({ queryKey: ['custom-fields', sid], queryFn: () => api('GET /spaces/:sid/custom-fields', { params: { sid } }), staleTime: 300_000 }));
	const all = $derived(fieldsQ.data?.fields ?? []);
	const fields = $derived(all.filter((f) => !hide.includes(f.name.toLowerCase())));
	let open = $state(true);

	const valueOf = (f: CustomField) => item.custom?.[f.id] ?? null;
	const formulaValue = (f: CustomField): number | null => {
		try {
			return evalFormula(parseFormula(f.formula ?? ''), formulaInputs(all, item));
		} catch {
			return null;
		}
	};

	async function save(f: CustomField, raw: string) {
		const v = raw.trim();
		const before = valueOf(f);
		if ((before === null ? '' : String(before)) === v) return;
		try {
			const value = v === '' ? null : f.dataType === 'NUMBER' && !f.kind ? Number(v) : v;
			const out = await api('PUT /items/:iid/custom/:fid', { params: { iid: item.id, fid: f.id }, body: { sid, value } });
			qc.setQueryData<Item[]>(qk.items(sid), (old) => replaceItem(old, out));
			qc.setQueryData<ItemDetail>(qk.item(item.id), (old) => (old ? { ...old, custom: out.custom } : old));
		} catch (e) {
			toastError(e, `Could not save ${f.name}`);
		}
	}
	const onKey = (e: KeyboardEvent) => {
		if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
	};
	const nameOf = (login: string) => members.find((m) => m.login === login)?.name ?? login;
</script>

{#if fields.length}
	<aside class="rounded-md border border-line" aria-label="More fields">
		<h2>
			<button class="flex w-full items-center gap-1 px-3 py-2 text-left text-sm font-semibold" aria-expanded={open} onclick={() => (open = !open)}>
				More fields <span class="flex-1"></span><ChevronDown size={16} class="transition-transform motion-fast {open ? '' : '-rotate-90'}" />
			</button>
		</h2>
		{#if open}
			<div class="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 border-t border-line p-3" transition:fold>
				{#each fields as f (f.id)}
					{@const id = `cf-${item.id}-${f.id}`}
					{@const v = valueOf(f)}
					{#if f.kind === 'checkbox'}
						<span class="field-label pt-1.5 text-muted" id={`${id}-l`}>{f.name}</span>
						<label class="flex items-center gap-2 pt-1 text-sm">
							<input {id} type="checkbox" aria-labelledby={`${id}-l`} disabled={!canEdit} checked={v === 'true'} onchange={(e) => save(f, e.currentTarget.checked ? 'true' : '')} />
							{v === 'true' ? 'Yes' : 'No'}
						</label>
					{:else if f.kind === 'people' || f.kind === 'labels'}
						{@const list = splitList(v)}
						<span class="field-label pt-1.5 text-muted" id={`${id}-l`}>{f.name}</span>
						<div class="flex flex-wrap items-center gap-1" role="group" aria-labelledby={`${id}-l`}>
							{#each list as x (x)}
								<span class="inline-flex items-center gap-1 rounded-sm bg-neutral-subtle px-1.5 text-sm">
									{f.kind === 'people' ? nameOf(x) : x}
									{#if canEdit}<button class="icon-btn size-4" aria-label={`Remove ${x} from ${f.name}`} onclick={() => save(f, list.filter((y) => y !== x).join(', '))}><X size={10} /></button>{/if}
								</span>
							{:else}
								{#if !canEdit}<span class="pt-1 text-sm text-muted">None</span>{/if}
							{/each}
							{#if canEdit}
								{#if f.kind === 'people' || f.choices?.length}
									{@const pool = f.kind === 'people' ? members.map((m) => ({ id: m.login, name: m.name ?? m.login })) : (f.choices ?? []).map((c) => ({ id: c, name: c }))}
									<select
										{id}
										class="input h-7 min-w-24 flex-1 text-sm"
										aria-label={`Add to ${f.name}`}
										value=""
										onchange={(e) => {
											const x = e.currentTarget.value;
											if (x) save(f, [...list, x].join(', '));
											e.currentTarget.value = '';
										}}
									>
										<option value="">{list.length ? 'Add…' : 'None'}</option>
										{#each pool.filter((o) => !list.some((y) => y.toLowerCase() === o.id.toLowerCase())) as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
									</select>
								{:else}
									<input
										{id}
										class="input h-7 min-w-24 flex-1 text-sm"
										aria-label={`Add to ${f.name}`}
										placeholder={list.length ? 'Add…' : 'None'}
										onkeydown={(e) => {
											const el = e.currentTarget;
											if (e.key === 'Enter' && el.value.trim()) {
												save(f, [...list, el.value.trim()].join(', '));
												el.value = '';
											}
										}}
									/>
								{/if}
							{/if}
						</div>
					{:else if f.kind === 'formula'}
						{@const n = formulaValue(f)}
						<span class="field-label pt-1.5 text-muted" id={`${id}-l`}>{f.name}</span>
						<output {id} class="pt-1 text-sm tabular-nums" aria-labelledby={`${id}-l`} title={f.formula}>{n === null ? 'None' : n}</output>
					{:else if f.kind === 'cascade'}
						{@const cv = splitCascade(v)}
						{@const tree = f.tree ?? {}}
						<label for={id} class="field-label pt-1.5 text-muted">{f.name}</label>
						<div class="flex flex-col gap-1">
							<select {id} class="input h-7 text-sm" disabled={!canEdit} value={cv?.parent ?? ''} onchange={(e) => save(f, e.currentTarget.value)}>
								<option value="">None</option>
								{#each Object.keys(tree) as p (p)}<option value={p}>{p}</option>{/each}
							</select>
							{#if cv && (tree[cv.parent]?.length ?? 0) > 0}
								<select class="input h-7 text-sm" aria-label={`${f.name}: ${cv.parent}`} disabled={!canEdit} value={cv.child ?? ''} onchange={(e) => save(f, joinCascade(cv.parent, e.currentTarget.value || null))}>
									<option value="">Any</option>
									{#each tree[cv.parent] ?? [] as c (c)}<option value={c}>{c}</option>{/each}
								</select>
							{/if}
						</div>
					{:else if f.kind === 'paragraph'}
						<label for={id} class="field-label pt-1.5 text-muted">{f.name}</label>
						<textarea {id} class="input min-h-16 py-1 text-sm" placeholder="None" maxlength="1000" disabled={!canEdit} value={v ?? ''} onchange={(e) => save(f, e.currentTarget.value)}></textarea>
					{:else if f.kind === 'url'}
						<label for={id} class="field-label pt-1.5 text-muted">{f.name}</label>
						<div class="flex items-center gap-1">
							<input {id} class="input h-7 min-w-0 flex-1 text-sm" type="url" placeholder="https://" disabled={!canEdit} value={v ?? ''} onkeydown={onKey} onchange={(e) => save(f, e.currentTarget.value)} />
							{#if v}<a class="icon-btn size-7" href={String(v)} target="_blank" rel="noopener noreferrer nofollow" aria-label={`Open ${f.name}`}><ExternalLink size={14} /></a>{/if}
						</div>
					{:else if f.kind === 'timestamp'}
						<label for={id} class="field-label pt-1.5 text-muted">{f.name}</label>
						<input {id} class="input h-7 text-sm" type="datetime-local" disabled={!canEdit} value={toLocalInput(v)} onchange={(e) => save(f, fromLocalInput(e.currentTarget.value))} />
					{:else}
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
					{/if}
				{/each}
			</div>
		{/if}
	</aside>
{/if}
