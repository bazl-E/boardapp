<!--
	Attachments of a work item: image thumbnails, inline video player, file chips; images and video open in the
	shared MediaViewer (#lib/media). Writers can delete. Uploads started with `upload(files)`
	(bind:this) show progress rows until they finish.

	<AttachmentList bind:this={attachments} itemId={item.id} sid={ctx.sid} canWrite={canWrite} onuploaded={(a) => ...} />
-->
<script lang="ts">
	import type { Attachment } from '@boardapp/shared/attachments';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { Download, File as FileIcon, FileInput, LayoutGrid, List, Paperclip, Play, Trash2 } from '@lucide/svelte';
	import DownloadAllButton from './zip/DownloadAllButton.svelte';
	import { forgetCover } from '#lib/board/covers.js';
	import { itemKeyFromPath } from './zip/index';
	import { qk } from '#lib/queries.js';
	import { api } from '#lib/api.js';
	import MediaViewer from '#lib/media/MediaViewer.svelte';
	import { closeMedia, mediaOf, openMedia, viewer } from '#lib/media/viewer.svelte.js';
	import { toast } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { attachmentsKey, formatBytes, uploadFiles } from './upload';

	let {
		itemId,
		sid = undefined,
		canWrite = false,
		title = 'Attachments',
		onuploaded = undefined,
		ondeleted = undefined,
		oninsert = undefined
	}: {
		/** When set, each attachment offers "Insert into description". */
		oninsert?: (a: Attachment) => void;
		itemId: string;
		sid?: string;
		canWrite?: boolean;
		title?: string;
		/** After each successful upload (for example to add its Markdown to the description). */
		onuploaded?: (a: Attachment) => void;
		ondeleted?: (a: Attachment) => void;
	} = $props();

	const qc = useQueryClient();
	const list = createQuery(() => ({
		queryKey: attachmentsKey(itemId),
		queryFn: async () => (await api('GET /items/:iid/attachments', { params: { iid: itemId } })).attachments,
		staleTime: 60_000
	}));
	const items = $derived(list.data ?? []);

	interface Pending {
		key: number;
		name: string;
		size: number;
		fraction: number;
	}
	let pending = $state<Pending[]>([]);
	let nextKey = 0;
	/** Repository problem from the last upload (empty repo, or the attachments branch became the default). */
	let notice = $state<{ tone: 'error' | 'warning'; text: string } | null>(null);

	/** Upload files to this item (one after another); refreshes the list as each finishes. */
	export async function upload(files: File[]): Promise<Attachment[]> {
		if (!files.length) return [];
		if (!canWrite) {
			toast('You need write access to the repository to attach files', 'error');
			return [];
		}
		notice = null;
		const keys = new Map<File, number>();
		for (const f of files) {
			const key = nextKey++;
			keys.set(f, key);
			pending.push({ key, name: f.name, size: f.size, fraction: 0 });
		}
		const res = await uploadFiles(itemId, files, {
			sid,
			onFileProgress: (f, fraction) => {
				const p = pending.find((x) => x.key === keys.get(f));
				if (p) p.fraction = fraction;
			},
			onFileDone: (f, r) => {
				pending = pending.filter((x) => x.key !== keys.get(f));
				if (r.attachment) {
					const { warning, ...a } = r.attachment;
					qc.setQueryData<Attachment[]>(attachmentsKey(itemId), (old) => [...(old ?? []).filter((x) => x.id !== a.id), a]);
					onuploaded?.(a);
					if (warning) notice = { tone: 'warning', text: warning };
				}
				if (r.error?.code === 'repo_empty') notice = { tone: 'error', text: r.error.message };
				else if (r.error) toast(`${f.name}: ${r.error.message}`, 'error');
			}
		});
		return res.ok.map((o) => o.attachment);
	}

	let deleting = $state<string | null>(null);
	async function remove(a: Attachment) {
		const ok = await confirmDialog({
			title: `Delete ${a.name}?`,
			message: 'Links to it in the description or comments will stop working.',
			confirmLabel: 'Delete attachment',
			tone: 'danger'
		});
		if (!ok) return;
		deleting = a.id;
		try {
			await api('DELETE /items/:iid/attachments/:id', { params: { iid: itemId, id: a.id } });
			qc.setQueryData<Attachment[]>(attachmentsKey(itemId), (old) => (old ?? []).filter((x) => x.id !== a.id));
			if (a.kind === 'image') forgetCover(itemId);
			if (viewer.open && viewer.list[viewer.index]?.id === a.id) closeMedia();
			ondeleted?.(a);
			toast(`${a.name} deleted`, 'success', undefined, 2500);
		} catch (e) {
			toast(`Could not delete ${a.name}: ${(e as Error).message}`, 'error');
		} finally {
			deleting = null;
		}
	}

	/* Delete all (row 192): writers only, behind a confirmation; one DELETE per file, failures are reported. */
	let deletingAll = $state(false);
	async function removeAll() {
		const all = [...items];
		if (!all.length || deletingAll) return;
		const ok = await confirmDialog({
			title: `Delete all ${all.length} attachment${all.length === 1 ? '' : 's'}?`,
			message: 'The files are removed from the repository. Links to them in the description or comments will stop working. This cannot be undone.',
			confirmLabel: 'Delete all',
			tone: 'danger'
		});
		if (!ok) return;
		deletingAll = true;
		const failed: string[] = [];
		for (const a of all) {
			try {
				await api('DELETE /items/:iid/attachments/:id', { params: { iid: itemId, id: a.id } });
				qc.setQueryData<Attachment[]>(attachmentsKey(itemId), (old) => (old ?? []).filter((x) => x.id !== a.id));
				if (viewer.open && viewer.list[viewer.index]?.id === a.id) closeMedia();
				ondeleted?.(a);
			} catch {
				failed.push(a.name);
			}
		}
		forgetCover(itemId);
		deletingAll = false;
		if (failed.length) toast(`Could not delete ${failed.join(', ')}`, 'error');
		else toast(`${all.length} attachment${all.length === 1 ? '' : 's'} deleted`, 'success', undefined, 2500);
	}

	/* Strip (thumbnails) or list (rows) view, remembered per viewer. */
	const VIEW_KEY = 'boardapp.attachments.view';
	let view = $state<'strip' | 'list'>('strip');
	try {
		if (typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_KEY) === 'list') view = 'list';
	} catch {
		/* storage blocked */
	}
	function setView(v: 'strip' | 'list') {
		view = v;
		try {
			localStorage.setItem(VIEW_KEY, v);
		} catch {
			/* storage blocked */
		}
	}

	/* Download all (zip/): the zip is named after the item key, from the cached item or the page path. */
	const zipKey = $derived(
		qc.getQueryData<{ key?: string }>(qk.item(itemId))?.key ?? (typeof location !== 'undefined' ? itemKeyFromPath(location.pathname) : undefined)
	);

	/** Opens the media viewer at this attachment, with all of the item's media in attachment order. */
	function show(a: Attachment, e: Event) {
		const list = mediaOf(items);
		openMedia(list, Math.max(0, list.findIndex((m) => m.id === a.id)), e.currentTarget as HTMLElement);
	}
</script>

<section class="flex flex-col gap-2" aria-label={title} data-testid="attachment-list">
	<h3 class="flex items-center gap-1.5 text-sm font-semibold text-muted">
		<Paperclip size={14} aria-hidden="true" />
		{title}
		{#if items.length}<span class="font-normal">({items.length})</span>{/if}
		{#if items.length}
			<span class="ml-auto flex items-center gap-1 font-normal">
				<span class="flex rounded-sm border border-line" role="group" aria-label="Attachment view">
					<button type="button" class="icon-btn size-6 rounded-none" aria-label="Strip view" aria-pressed={view === 'strip'} onclick={() => setView('strip')}><LayoutGrid size={12} aria-hidden="true" /></button>
					<button type="button" class="icon-btn size-6 rounded-none" aria-label="List view" aria-pressed={view === 'list'} onclick={() => setView('list')}><List size={12} aria-hidden="true" /></button>
				</span>
				<DownloadAllButton attachments={items} itemKey={zipKey} />
				{#if canWrite}
					<button type="button" class="icon-btn size-6" aria-label="Delete all attachments" title="Delete all attachments" disabled={deletingAll} onclick={removeAll}><Trash2 size={12} aria-hidden="true" /></button>
				{/if}
			</span>
		{/if}
	</h3>

	{#if notice}
		<p
			class="rounded-md px-3 py-2 text-sm {notice.tone === 'error' ? 'bg-danger-subtle text-danger-text' : 'bg-warning-subtle text-warning-text'}"
			role={notice.tone === 'error' ? 'alert' : 'status'}
			data-testid="attachment-notice"
		>
			{notice.text}
		</p>
	{/if}

	{#if list.isPending}
		<p class="text-sm text-muted">Loading attachments...</p>
	{:else if list.isError}
		<p class="text-sm text-danger-text">Could not load attachments. <button type="button" class="text-link underline" onclick={() => list.refetch()}>Retry</button></p>
	{:else if !items.length && !pending.length}
		<p class="text-sm text-muted">{canWrite ? 'No attachments yet. Drop files here or paste an image into the description or a comment.' : 'No attachments.'}</p>
	{/if}

	{#if items.length && view === 'list'}
		<table class="w-full text-sm" aria-label="Attachment list">
			<thead class="text-left text-xs text-muted"><tr><th class="py-1 font-semibold">Name</th><th class="py-1 font-semibold">Size</th><th class="py-1"><span class="sr-only">Actions</span></th></tr></thead>
			<tbody>
				{#each items as a (a.id)}
					<tr class="border-t border-line">
						<td class="max-w-0 truncate py-1 pr-2">
							{#if a.kind === 'file'}<a href={a.url} download={a.name} class="text-link hover:underline">{a.name}</a>{:else}<button type="button" class="text-link hover:underline" onclick={(e) => show(a, e)}>{a.name}</button>{/if}
						</td>
						<td class="py-1 pr-2 whitespace-nowrap text-muted">{formatBytes(a.size)}</td>
						<td class="py-1 text-right whitespace-nowrap">
							<a class="icon-btn size-6" href={a.url} download={a.name} aria-label="Download {a.name}"><Download size={12} aria-hidden="true" /></a>
							{#if oninsert && canWrite}<button type="button" class="icon-btn size-6" aria-label="Insert {a.name} into the description" onclick={() => oninsert?.(a)}><FileInput size={12} aria-hidden="true" /></button>{/if}
							{#if canWrite}<button type="button" class="icon-btn size-6" aria-label="Delete {a.name}" disabled={deleting === a.id} onclick={() => remove(a)}><Trash2 size={12} aria-hidden="true" /></button>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
	{#if (items.length && view === 'strip') || pending.length}
		<ul class="flex flex-wrap gap-2">
			{#each view === 'strip' ? items : [] as a (a.id)}
				<li class="group relative">
					{#if a.kind === 'image'}
						<button type="button" class="block size-24 overflow-hidden rounded-md border border-line bg-canvas" onclick={(e) => show(a, e)} aria-label="Open {a.name}">
							<img src={a.url} alt={a.name} loading="lazy" class="size-full object-cover" />
						</button>
					{:else if a.kind === 'video'}
						<button type="button" class="relative block h-24 w-40 overflow-hidden rounded-md border border-line bg-inverse-bg" onclick={(e) => show(a, e)} aria-label="Play {a.name}">
							<video src={a.url} preload="metadata" muted class="size-full object-cover" aria-hidden="true"></video>
							<span class="absolute inset-0 flex items-center justify-center text-inverse-text"><Play size={24} aria-hidden="true" /></span>
						</button>
					{:else}
						<a href={a.url} download={a.name} class="flex h-12 max-w-60 items-center gap-2 rounded-md border border-line bg-raised px-3 text-sm text-fg hover:bg-hover" title={a.name}>
							<FileIcon size={16} aria-hidden="true" class="shrink-0 text-muted" />
							<span class="truncate">{a.name}</span>
							<span class="shrink-0 text-muted">{formatBytes(a.size)}</span>
						</a>
					{/if}
					{#if canWrite}
						<button
							type="button"
							class="icon-btn absolute -top-2 -right-2 size-6 rounded-full border border-line bg-raised opacity-0 shadow-overlay reveal group-hover:opacity-100 focus-visible:opacity-100"
							aria-label="Delete {a.name}"
							disabled={deleting === a.id}
							onclick={() => remove(a)}
						>
							<Trash2 size={12} aria-hidden="true" />
						</button>
						{#if oninsert}
							<button
								type="button"
								class="icon-btn absolute -bottom-2 -right-2 size-6 rounded-full border border-line bg-raised opacity-0 shadow-overlay reveal group-hover:opacity-100 focus-visible:opacity-100"
								aria-label="Insert {a.name} into the description"
								onclick={() => oninsert?.(a)}
							>
								<FileInput size={12} aria-hidden="true" />
							</button>
						{/if}
					{/if}
				</li>
			{/each}
			{#each pending as p (p.key)}
				<li class="flex h-12 w-48 flex-col justify-center gap-1 rounded-md border border-dashed border-line px-3 text-sm" aria-live="polite">
					<span class="truncate text-fg">Uploading {p.name}...</span>
					<span class="h-1 w-full overflow-hidden rounded-full bg-hover" role="progressbar" aria-label="Uploading {p.name}" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)}>
						<span class="meter block h-full bg-accent" style="width: {Math.round(p.fraction * 100)}%"></span>
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<MediaViewer />
