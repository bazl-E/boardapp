<!-- Dialogs the card menu opens: change parent, labels, link work item and cover (rows 10, 12, 179, 181). -->
<script module lang="ts">
	import type { Item } from '@boardapp/shared';
	export type CardDialog = { kind: 'parent' | 'labels' | 'link' | 'cover'; item: Item } | null;
</script>

<script lang="ts">
	import type { SpaceDetail } from '@boardapp/shared';
	import { COVER_COLORS, COVER_GRADIENTS, coverFor, isFieldLabel, type CoverChoice } from '@boardapp/shared';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import Modal from '#lib/ui/Modal.svelte';
	import LabelPicker from '#lib/ui/LabelPicker.svelte';
	import ItemSearch from '#lib/item/ItemSearch.svelte';
	import { LINK_KINDS, linkItems, setItemLabels, setParentOf, type LinkKind } from '#lib/item/quickActions.js';
	import { uploadAttachment } from '#lib/attachments/upload.js';
	import { forgetCover } from './covers';
	import { COVER_NAMES, coverBackground } from './coverStyle';
	import { Check, Upload } from '@lucide/svelte';

	let { sid, space, items, dialog = $bindable(null) }: { sid: string; space: SpaceDetail; items: Item[]; dialog: CardDialog } = $props();
	const qc = useQueryClient();
	const it = $derived(dialog ? (items.find((x) => x.id === dialog!.item.id) ?? dialog.item) : null);
	let open = $state(false);
	$effect(() => {
		open = !!dialog;
	});
	const close = () => (dialog = null);

	/* parent: an item of a higher level (epics for stories, stories for sub-tasks) */
	const levels = $derived(space.config.workTypes.levels);
	const levelOf = (t: string | null) => (t ? (levels[t] ?? 0) : 0);
	const parents = $derived(it ? items.filter((x) => x.id !== it!.id && levelOf(x.type) > levelOf(it!.type)) : []);
	const currentParent = $derived(it?.parentId ? items.find((x) => x.id === it!.parentId) : undefined);
	async function pickParent(p: Item | null) {
		if (!it) return;
		const target = it;
		close();
		if (await setParentOf(qc, sid, target, p?.id ?? null)) toast(p ? `${target.key} is now under ${p.key}` : `${target.key} has no parent now`);
	}

	/* labels */
	const labelsQ = createQuery(() => ({ queryKey: qk.labels(sid), queryFn: () => api('GET /spaces/:sid/labels', { params: { sid } }), staleTime: 300_000, enabled: dialog?.kind === 'labels' }));
	const plain = $derived(it ? it.labels.map((l) => l.name).filter((n) => !isFieldLabel(n)) : []);
	function setPlain(names: string[]) {
		if (!it) return;
		const keep = it.labels.map((l) => l.name).filter((n) => isFieldLabel(n));
		setItemLabels(qc, sid, it, [...names, ...keep], labelsQ.data?.labels ?? []);
	}
	async function createLabel(name: string) {
		try {
			await api('PUT /spaces/:sid/labels', { params: { sid }, body: { ops: [{ op: 'create', name }] } });
			qc.invalidateQueries({ queryKey: qk.labels(sid) });
		} catch (e) {
			toastError(e, 'Could not create the label');
		}
	}

	/* link */
	let linkKind = $state<LinkKind>('relates');
	async function pickLink(target: Item) {
		if (!it) return;
		const src = it;
		close();
		if (await linkItems(qc, sid, src, linkKind, target)) toast(`${src.key} ${LINK_KINDS.find((k) => k.id === linkKind)?.label} ${target.key}`);
	}

	/* cover */
	const attQ = createQuery(() => ({
		queryKey: ['attachments', dialog?.item.id ?? ''],
		queryFn: () => api('GET /items/:iid/attachments', { params: { iid: dialog!.item.id } }),
		enabled: dialog?.kind === 'cover'
	}));
	const images = $derived((attQ.data?.attachments ?? []).filter((a) => a.kind === 'image'));
	// The picked cover lives in the space settings (`covers`), not in the item.
	const picked = $derived(it ? coverFor(space.config.covers, it.id) : null);
	const isPicked = (c: CoverChoice | null) => JSON.stringify(c) === JSON.stringify(picked);
	let busy = $state(false);
	async function setCover(choice: CoverChoice | null) {
		if (!it || busy) return;
		busy = true;
		try {
			const r = await api('PUT /items/:iid/cover', { params: { iid: it.id }, body: { sid, cover: choice } });
			qc.setQueryData<SpaceDetail>(qk.space(sid), (old) => (old ? { ...old, config: { ...old.config, rev: r.rev, covers: r.covers } } : old));
			forgetCover(it.id);
			qc.invalidateQueries({ queryKey: ['attachments', it.id] });
			toast(choice?.kind === 'none' ? 'Cover removed' : choice ? 'Cover set' : 'The first image is the cover again');
			close();
		} catch (e) {
			toastError(e, 'Could not change the cover');
		} finally {
			busy = false;
		}
	}
	let fileEl: HTMLInputElement | undefined = $state();
	async function upload(f: File | undefined) {
		if (!f || !it) return;
		if (!f.type.startsWith('image/')) return toast('Pick an image file for the cover', 'error');
		busy = true;
		try {
			const a = await uploadAttachment(it.id, f, { sid });
			busy = false;
			await setCover({ kind: 'image', id: a.id });
		} catch (e) {
			toastError(e, 'Could not upload the image');
		} finally {
			busy = false;
		}
	}
</script>

{#if dialog && it}
	{#if dialog.kind === 'parent'}
		<Modal bind:open title={`Parent of ${it.key}`} onclose={close}>
			{#if currentParent}<p class="mb-2 text-sm">Now under <span class="font-mono">{currentParent.key}</span> {currentParent.title}</p>{/if}
			{#if parents.length}
				<ItemSearch items={parents} onselect={pickParent} placeholder="Search parents by key or title" />
			{:else}
				<p class="text-sm text-muted">No work item of a higher level can be the parent of this {it.type ?? 'item'}.</p>
			{/if}
			{#snippet footer()}
				{#if it.parentId}<button class="btn btn-subtle" onclick={() => pickParent(null)}>Remove parent</button>{/if}
				<button class="btn btn-secondary" onclick={close}>Cancel</button>
			{/snippet}
		</Modal>
	{:else if dialog.kind === 'labels'}
		<Modal bind:open title={`Labels of ${it.key}`} onclose={close}>
			<LabelPicker all={labelsQ.data?.labels ?? []} selected={plain} onchange={setPlain} oncreate={createLabel} />
			{#snippet footer()}<button class="btn btn-primary" onclick={close}>Done</button>{/snippet}
		</Modal>
	{:else if dialog.kind === 'link'}
		<Modal bind:open title={`Link ${it.key}`} onclose={close}>
			<label class="mb-2 flex flex-col gap-1 text-sm">This work item
				<select class="input" bind:value={linkKind}>{#each LINK_KINDS as k (k.id)}<option value={k.id}>{k.label}</option>{/each}</select>
			</label>
			<ItemSearch items={items} exclude={[it.id]} onselect={pickLink} />
			{#snippet footer()}<button class="btn btn-secondary" onclick={close}>Cancel</button>{/snippet}
		</Modal>
	{:else}
		<Modal bind:open title={`Cover of ${it.key}`} onclose={close}>
			<div class="flex flex-col gap-4" aria-busy={busy}>
				<section aria-labelledby="cv-img">
					<h3 id="cv-img" class="mb-1 text-sm font-semibold">Images attached to this item</h3>
					{#if attQ.isLoading}<p class="text-sm text-muted">Loading…</p>
					{:else if images.length}
						<ul class="grid grid-cols-3 gap-2">
							{#each images as a (a.id)}
								<li>
									<button type="button" class="relative block w-full overflow-hidden rounded-sm border {isPicked({ kind: 'image', id: a.id }) ? 'border-accent' : 'border-line'}" aria-pressed={isPicked({ kind: 'image', id: a.id })} aria-label={`Use ${a.name} as the cover`} onclick={() => setCover({ kind: 'image', id: a.id })} disabled={busy}>
										<img src={a.url} alt="" class="block h-16 w-full object-cover" />
									</button>
								</li>
							{/each}
						</ul>
					{:else}<p class="text-sm text-muted">No images yet. Upload one below.</p>{/if}
					<input bind:this={fileEl} type="file" accept="image/*" class="sr-only" tabindex="-1" aria-hidden="true" onchange={(e) => upload(e.currentTarget.files?.[0])} />
					<button type="button" class="btn btn-secondary btn-sm mt-2" disabled={busy} onclick={() => fileEl?.click()}><Upload size={14} /> Upload image</button>
				</section>
				{#each [['Colours', COVER_COLORS], ['Gradients', COVER_GRADIENTS]] as const as [title, list] (title)}
					<section>
						<h3 class="mb-1 text-sm font-semibold">{title}</h3>
						<ul class="flex flex-wrap gap-2">
							{#each list as c (c)}
								<li>
									<button type="button" class="flex size-9 items-center justify-center rounded-sm border-2 {isPicked({ kind: 'color', color: c }) ? 'border-fg' : 'border-transparent'}" style:background={coverBackground(c)} aria-pressed={isPicked({ kind: 'color', color: c })} aria-label={COVER_NAMES[c]} title={COVER_NAMES[c]} disabled={busy} onclick={() => setCover({ kind: 'color', color: c })}>
										{#if isPicked({ kind: 'color', color: c })}<Check size={16} class="text-white" />{/if}
									</button>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>
			{#snippet footer()}
				{#if picked}<button class="btn btn-subtle" disabled={busy} onclick={() => setCover(null)}>Use the first image</button>{/if}
				<button class="btn btn-subtle text-danger-text" disabled={busy || picked?.kind === 'none'} onclick={() => setCover({ kind: 'none' })}>Remove cover</button>
				<button class="btn btn-secondary" onclick={close}>Close</button>
			{/snippet}
		</Modal>
	{/if}
{/if}
