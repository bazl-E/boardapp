<!--
	"Download all (N)": fetches every attachment through the proxy (with the session cookie), builds one zip in
	the browser and saves it as `<KEY>-attachments.zip`. Hidden with fewer than 2 attachments. Shows
	"Preparing 3 of 8..." with Cancel while it runs; files that fail are listed in failed-files.txt.

	<DownloadAllButton attachments={items} itemKey="APP-12" />
-->
<script lang="ts">
	import type { Attachment } from '@boardapp/shared/attachments';
	import { Download, X } from '@lucide/svelte';
	import { toast } from '#lib/toast.svelte.js';
	import { confirmDialog } from '#lib/ui/confirm.js';
	import { buildZip, checkZipSize, saveBlob, zipFileName } from './index';

	let { attachments, itemKey = undefined }: { attachments: Attachment[]; itemKey?: string } = $props();

	let progress = $state<{ index: number; total: number } | null>(null);
	let controller: AbortController | null = null;

	async function start() {
		if (progress || attachments.length < 2) return;
		const files = [...attachments];
		const size = checkZipSize(files.map((a) => a.size));
		if (size.kind === 'refuse') {
			toast(size.message, 'error');
			return;
		}
		if (size.kind === 'warn' && !(await confirmDialog({ title: 'Download a large zip?', message: size.message, confirmLabel: 'Download' }))) return;
		controller = new AbortController();
		progress = { index: 0, total: files.length };
		try {
			const out = await buildZip(
				files.map((a) => ({ name: a.name, url: a.url, type: a.type, size: a.size })),
				{ signal: controller.signal, onProgress: (p) => (progress = { index: p.index, total: p.total }) }
			);
			if (!out.added) {
				toast('None of the attachments could be downloaded', 'error');
				return;
			}
			saveBlob(out.blob, zipFileName(itemKey));
			if (out.failed.length) {
				const n = out.failed.length;
				toast(`${n} ${n === 1 ? 'file was' : 'files were'} skipped, see failed-files.txt in the zip`, 'error');
			}
		} catch (e) {
			if ((e as Error).name === 'AbortError') toast('Download cancelled', 'info', undefined, 2500);
			else toast(`Could not build the zip: ${(e as Error).message}`, 'error');
		} finally {
			progress = null;
			controller = null;
		}
	}

	function cancel() {
		controller?.abort();
	}
</script>

{#if attachments.length >= 2}
	{#if progress}
		<span class="flex items-center gap-1 text-xs text-muted" role="status" data-testid="zip-progress">
			Preparing {Math.max(progress.index, 1)} of {progress.total}...
			<button type="button" class="btn btn-subtle h-6 px-1.5 text-xs" onclick={cancel}><X size={12} aria-hidden="true" /> Cancel</button>
		</span>
	{:else}
		<button type="button" class="btn btn-subtle h-6 px-1.5 text-xs" onclick={start} aria-label="Download all {attachments.length} attachments as a zip">
			<Download size={12} aria-hidden="true" /> Download all ({attachments.length})
		</button>
	{/if}
{/if}
