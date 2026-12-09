<!--
	Attachments of a work item: image thumbnails, inline video player, file chips; images and video open in a
	lightbox (arrows to move, Escape to close). Writers can delete. Uploads started with `upload(files)`
	(bind:this) show progress rows until they finish.

	<AttachmentList bind:this={attachments} itemId={item.id} sid={ctx.sid} canWrite={canWrite} onuploaded={(a) => ...} />
-->
<script lang="ts">
	import type { Attachment } from '@boardapp/shared/attachments';
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { ChevronLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileInput, LayoutGrid, List, Paperclip, Play, Trash2, X } from '@lucide/svelte';
	import { zipStore } from './zip';
	import { api } from '$lib/api';
	import { toast } from '$lib/toast.svelte';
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
	const media = $derived(items.filter((a) => a.kind !== 'file'));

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
		if (!confirm(`Delete ${a.name}? Links to it in the description or comments will stop working.`)) return;
		deleting = a.id;
		try {
			await api('DELETE /items/:iid/attachments/:id', { params: { iid: itemId, id: a.id } });
			qc.setQueryData<Attachment[]>(attachmentsKey(itemId), (old) => (old ?? []).filter((x) => x.id !== a.id));
			if (open?.id === a.id) open = null;
			ondeleted?.(a);
			toast(`${a.name} deleted`, 'success', undefined, 2500);
		} catch (e) {
			toast(`Could not delete ${a.name}: ${(e as Error).message}`, 'error');
		} finally {
			deleting = null;
		}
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

	/* Download all: fetch each file and save one zip (stored, built in the browser). */
	let zipping = $state(false);
	async function downloadAll() {
		if (!items.length || zipping) return;
		zipping = true;
		try {
			const files = await Promise.all(
				items.map(async (a) => {
					const r = await fetch(a.url, { credentials: 'include' });
					if (!r.ok) throw new Error(`${a.name}: ${r.status}`);
					return { name: a.name, data: new Uint8Array(await r.arrayBuffer()) };
				})
			);
			const blob = new Blob([zipStore(files) as BlobPart], { type: 'application/zip' });
			const href = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = href;
			link.download = `${title.replace(/[^\w.-]+/g, '-').toLowerCase()}.zip`;
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(href), 10_000);
		} catch (e) {
			toast(`Could not download the attachments: ${(e as Error).message}`, 'error');
		} finally {
			zipping = false;
		}
	}

	let open = $state<Attachment | null>(null);
	const openIndex = $derived(open ? media.findIndex((m) => m.id === open!.id) : -1);
	function step(d: number) {
		if (openIndex < 0 || media.length < 2) return;
		open = media[(openIndex + d + media.length) % media.length]!;
	}
	function onKey(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			e.stopPropagation();
			open = null;
		} else if (e.key === 'ArrowRight') step(1);
		else if (e.key === 'ArrowLeft') step(-1);
	}
</script>

<svelte:window onkeydown={onKey} />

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
				<button type="button" class="btn btn-subtle h-6 px-1.5 text-xs" onclick={downloadAll} disabled={zipping}><Download size={12} aria-hidden="true" /> {zipping ? 'Zipping…' : 'Download all'}</button>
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
							{#if a.kind === 'file'}<a href={a.url} download={a.name} class="text-link hover:underline">{a.name}</a>{:else}<button type="button" class="text-link hover:underline" onclick={() => (open = a)}>{a.name}</button>{/if}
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
						<button type="button" class="block size-24 overflow-hidden rounded-md border border-line bg-canvas" onclick={() => (open = a)} aria-label="Open {a.name}">
							<img src={a.url} alt={a.name} loading="lazy" class="size-full object-cover" />
						</button>
					{:else if a.kind === 'video'}
						<button type="button" class="relative block h-24 w-40 overflow-hidden rounded-md border border-line bg-inverse-bg" onclick={() => (open = a)} aria-label="Play {a.name}">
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
							class="icon-btn absolute -top-2 -right-2 size-6 rounded-full border border-line bg-raised opacity-0 shadow-overlay group-hover:opacity-100 focus-visible:opacity-100"
							aria-label="Delete {a.name}"
							disabled={deleting === a.id}
							onclick={() => remove(a)}
						>
							<Trash2 size={12} aria-hidden="true" />
						</button>
						{#if oninsert}
							<button
								type="button"
								class="icon-btn absolute -bottom-2 -right-2 size-6 rounded-full border border-line bg-raised opacity-0 shadow-overlay group-hover:opacity-100 focus-visible:opacity-100"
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
						<span class="block h-full bg-accent transition-[width]" style="width: {Math.round(p.fraction * 100)}%"></span>
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if open}
	<div class="z-modal fixed inset-0 flex flex-col bg-black/85" role="dialog" aria-modal="true" aria-label={open.name} data-testid="attachment-lightbox">
		<div class="flex items-center gap-2 px-4 py-2 text-white">
			<span class="min-w-0 flex-1 truncate text-base">{open.name} <span class="text-sm opacity-70">{formatBytes(open.size)}</span></span>
			<a class="icon-btn text-white hover:bg-white/10" href={open.url} download={open.name} aria-label="Download {open.name}"><Download size={18} aria-hidden="true" /></a>
			<a class="icon-btn text-white hover:bg-white/10" href={open.githubUrl} target="_blank" rel="noopener noreferrer" aria-label="Open on GitHub"><ExternalLink size={18} aria-hidden="true" /></a>
			{#if canWrite}
				<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Delete {open.name}" onclick={() => remove(open!)}><Trash2 size={18} aria-hidden="true" /></button>
			{/if}
			<button type="button" class="icon-btn text-white hover:bg-white/10" aria-label="Close" onclick={() => (open = null)}><X size={20} aria-hidden="true" /></button>
		</div>
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="relative flex min-h-0 flex-1 items-center justify-center p-4" onclick={(e) => e.target === e.currentTarget && (open = null)}>
			{#if media.length > 1}
				<button type="button" class="icon-btn absolute left-4 text-white hover:bg-white/10" aria-label="Previous" onclick={() => step(-1)}><ChevronLeft size={28} aria-hidden="true" /></button>
				<button type="button" class="icon-btn absolute right-4 text-white hover:bg-white/10" aria-label="Next" onclick={() => step(1)}><ChevronRight size={28} aria-hidden="true" /></button>
			{/if}
			{#if open.kind === 'image'}
				<img src={open.url} alt={open.name} class="max-h-full max-w-full object-contain" />
			{:else}
				{#key open.id}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video src={open.url} controls autoplay class="max-h-full max-w-full"></video>
				{/key}
			{/if}
		</div>
	</div>
{/if}
