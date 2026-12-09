<!-- Markdown textarea with a Preview tab (rendered by /api/markdown) and @mention autocomplete.
     With `paste`, pasted or dropped images, videos and files upload as attachments and insert Markdown at the cursor. -->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { api } from '#lib/api.js';
	import { pasteUpload, type PasteUploadParams } from '#lib/attachments/pasteFiles.js';
	import { renderBody } from './attachmentHtml';

	let {
		value = $bindable(''),
		members = [],
		rows = 5,
		placeholder = 'Write in Markdown',
		label = 'Text',
		onsubmit,
		paste = undefined
	}: { value?: string; members?: User[]; rows?: number; placeholder?: string; label?: string; onsubmit?: () => void; paste?: PasteUploadParams } = $props();

	let tab = $state<'write' | 'preview'>('write');
	let html = $state('');
	let previewError = $state('');
	let loading = $state(false);
	let ta: HTMLTextAreaElement | undefined = $state();
	let mention = $state<{ q: string; start: number } | null>(null);
	const matches = $derived(
		mention ? members.filter((m) => m.login.toLowerCase().startsWith(mention!.q.toLowerCase()) || (m.name ?? '').toLowerCase().startsWith(mention!.q.toLowerCase())).slice(0, 6) : []
	);

	async function preview() {
		tab = 'preview';
		loading = true;
		previewError = '';
		try {
			html = (await api('POST /markdown', { body: { text: value } })).html;
		} catch (e) {
			// REV-21: the message is shown as text, never through {@html}.
			html = '';
			previewError = (e as Error).message || 'Something went wrong';
		} finally {
			loading = false;
		}
	}
	function onInput() {
		if (!ta) return;
		const pos = ta.selectionStart;
		const before = value.slice(0, pos);
		const m = /(^|\s)@([a-zA-Z0-9-]*)$/.exec(before);
		mention = m ? { q: m[2]!, start: pos - m[2]!.length - 1 } : null;
	}
	function pick(u: User) {
		if (!mention || !ta) return;
		const pos = ta.selectionStart;
		value = value.slice(0, mention.start) + '@' + u.login + ' ' + value.slice(pos);
		mention = null;
		ta.focus();
	}
	function onKey(e: KeyboardEvent) {
		if (mention && matches.length && (e.key === 'Enter' || e.key === 'Tab')) {
			e.preventDefault();
			pick(matches[0]!);
		} else if (e.key === 'Escape' && mention) {
			e.stopPropagation();
			mention = null;
		} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			onsubmit?.();
		}
	}
</script>

<div class="rounded-sm border border-line-strong bg-raised">
	<div class="flex gap-1 border-b border-line px-1 pt-1" role="tablist">
		<button type="button" role="tab" aria-selected={tab === 'write'} class="rounded-t-sm px-2 py-1 text-sm {tab === 'write' ? 'bg-sunken font-semibold' : 'text-muted'}" onclick={() => (tab = 'write')}>Write</button>
		<button type="button" role="tab" aria-selected={tab === 'preview'} class="rounded-t-sm px-2 py-1 text-sm {tab === 'preview' ? 'bg-sunken font-semibold' : 'text-muted'}" onclick={preview}>Preview</button>
	</div>
	{#if tab === 'write'}
		<div class="relative">
			<textarea bind:this={ta} class="block w-full resize-y bg-transparent p-2 text-base outline-none" {rows} {placeholder} aria-label={label} bind:value oninput={onInput} onkeydown={onKey} use:pasteUpload={paste ?? { itemId: null }}></textarea>
			{#if matches.length}
				<ul class="z-dropdown absolute bottom-full left-2 mb-1 w-60 rounded-md border border-line bg-raised py-1 shadow-overlay" role="listbox" aria-label="People">
					{#each matches as u (u.login)}
						<li><button type="button" class="menu-item" onmousedown={(e) => e.preventDefault()} onclick={() => pick(u)}><span class="font-semibold">{u.name ?? u.login}</span><span class="text-sm text-muted">@{u.login}</span></button></li>
					{/each}
				</ul>
			{/if}
		</div>
	{:else}
		<div class="prose-body min-h-20 p-2" aria-busy={loading}>
			{#if loading}<div class="skeleton h-4 w-2/3"></div>{:else if previewError}<p role="alert">Preview failed: {previewError}</p>{:else if html}{@html renderBody(html)}{:else}<p class="text-muted">Nothing to preview</p>{/if}
		</div>
	{/if}
</div>
