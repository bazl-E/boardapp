<!-- Markdown textarea with a formatting toolbar, a Preview tab (rendered by /api/markdown) and @mention autocomplete.
     GitHub stores Markdown, so the toolbar, text style menu, insert menu and shortcuts write Markdown (editorCommands.ts)
     and keep the browser's undo history. Text colour is not offered: GitHub strips it from issue bodies.
     With `paste`, pasted or dropped images, videos and files upload as attachments and insert Markdown at the cursor. -->
<script lang="ts">
	import type { Item, User } from '@boardapp/shared';
	import { api } from '#lib/api.js';
	import { pasteUpload, type PasteUploadParams } from '#lib/attachments/pasteFiles.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import Menu from '#lib/ui/Menu.svelte';
	import { renderBody } from './attachmentHtml';
	import {
		headingAt,
		insertCodeBlock,
		insertDecision,
		insertDetails,
		insertDivider,
		insertInline,
		insertLink,
		insertMentionTrigger,
		insertPanel,
		insertTable,
		isoDate,
		runAction,
		searchEmoji,
		setHeading,
		shortcutAction,
		toggleList,
		toggleMark,
		toggleQuote,
		diffRange,
		type PanelKind,
		type Sel
	} from './editorCommands';
	import {
		AtSign,
		Bold,
		Calendar,
		ChevronDown,
		ChevronRight,
		CircleCheck,
		CircleX,
		Code,
		Ellipsis,
		Hash,
		Info,
		Italic,
		Lightbulb,
		Link,
		List,
		ListOrdered,
		ListTodo,
		Minus,
		Plus,
		Quote,
		Redo2,
		Smile,
		SquareCode,
		StickyNote,
		Strikethrough,
		Table,
		TriangleAlert,
		Undo2
	} from '@lucide/svelte';

	let {
		value = $bindable(''),
		members = [],
		items = undefined,
		rows = 5,
		placeholder = 'Write in Markdown',
		label = 'Text',
		onsubmit,
		paste = undefined
	}: {
		value?: string;
		members?: User[];
		/** Work items offered by Insert > Work item; defaults to the current space's items. */
		items?: Item[];
		rows?: number;
		placeholder?: string;
		label?: string;
		onsubmit?: () => void;
		paste?: PasteUploadParams;
	} = $props();

	const spaceCtx = getSpaceCtx();
	const pickable = $derived(items ?? spaceCtx?.items ?? []);

	let tab = $state<'write' | 'preview'>('write');
	let html = $state('');
	let previewError = $state('');
	let loading = $state(false);
	let ta: HTMLTextAreaElement | undefined = $state();
	let mention = $state<{ q: string; start: number } | null>(null);
	const matches = $derived(
		mention ? members.filter((m) => m.login.toLowerCase().startsWith(mention!.q.toLowerCase()) || (m.name ?? '').toLowerCase().startsWith(mention!.q.toLowerCase())).slice(0, 6) : []
	);

	const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
	const mod = isMac ? '⌘' : 'Ctrl+';
	const alt = isMac ? '⌥' : 'Alt+';
	const shift = isMac ? '⇧' : 'Shift+';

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
		const before = ta.value.slice(0, pos);
		const m = /(^|\s)@([a-zA-Z0-9-]*)$/.exec(before);
		mention = m ? { q: m[2]!, start: pos - m[2]!.length - 1 } : null;
		curHeading = headingAt({ text: ta.value, start: ta.selectionStart, end: ta.selectionEnd });
	}
	function pick(u: User) {
		if (!mention || !ta) return;
		const start = mention.start;
		apply((s) => ({ ...insertInline({ ...s, start, end: s.start }, '@' + u.login + ' ') }));
		mention = null;
	}

	/**
	 * Apply a command to the textarea. Only the changed range is replaced, through insertText, so the
	 * browser's own undo and redo (Ctrl/Cmd+Z, the toolbar buttons) cover it. Falls back to setting the value.
	 */
	function apply(fn: (s: Sel) => Sel) {
		if (!ta) return;
		const cur: Sel = { text: ta.value, start: ta.selectionStart, end: ta.selectionEnd };
		const next = fn(cur);
		const d = diffRange(cur.text, next.text);
		ta.focus();
		if (d.from !== d.to || d.insert) {
			ta.setSelectionRange(d.from, d.to);
			let ok = false;
			try {
				ok = d.insert ? document.execCommand('insertText', false, d.insert) : document.execCommand('delete');
			} catch {
				ok = false;
			}
			if (!ok || ta.value !== next.text) {
				ta.value = next.text;
				ta.dispatchEvent(new Event('input', { bubbles: true }));
			}
		}
		value = ta.value;
		ta.setSelectionRange(next.start, next.end);
		curHeading = headingAt(next);
	}
	function history(cmd: 'undo' | 'redo') {
		if (!ta) return;
		ta.focus();
		try {
			document.execCommand(cmd);
		} catch {
			/* not supported: the keyboard shortcut still works */
		}
		value = ta.value;
	}

	function onKey(e: KeyboardEvent) {
		if (mention && matches.length && (e.key === 'Enter' || e.key === 'Tab')) {
			e.preventDefault();
			pick(matches[0]!);
			return;
		}
		if (e.key === 'Escape' && mention) {
			e.stopPropagation();
			mention = null;
			return;
		}
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			onsubmit?.();
			return;
		}
		const a = shortcutAction(e);
		if (a) {
			e.preventDefault();
			e.stopPropagation();
			apply((s) => runAction(s, a));
		}
	}

	/* text style */
	let curHeading = $state(0);
	const STYLES = [0, 1, 2, 3, 4, 5, 6].map((n) => ({ n, name: n ? `Heading ${n}` : 'Normal text' }));

	/* emoji and work item pickers */
	let popup = $state<'emoji' | 'item' | null>(null);
	let popupQ = $state('');
	let popupInput: HTMLInputElement | undefined = $state();
	const emojis = $derived(searchEmoji(popupQ));
	const itemHits = $derived.by(() => {
		const s = popupQ.trim().toLowerCase();
		const list = s ? pickable.filter((i) => i.key.toLowerCase().includes(s) || i.title.toLowerCase().includes(s)) : pickable;
		return list.slice(0, 8);
	});
	function openPopup(p: 'emoji' | 'item') {
		popup = p;
		popupQ = '';
		queueMicrotask(() => popupInput?.focus());
	}
	function closePopup() {
		popup = null;
		ta?.focus();
	}
	function insertAndClose(text: string) {
		popup = null;
		apply((s) => insertInline(s, text));
	}
	function onPopupKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			closePopup();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (popup === 'emoji' && emojis[0]) insertAndClose(emojis[0].e);
			else if (popup === 'item') {
				const typed = popupQ.trim();
				if (itemHits[0]) insertAndClose(itemHits[0].key);
				else if (/^[A-Za-z][A-Za-z0-9._-]*-\d+$/.test(typed)) insertAndClose(typed.toUpperCase());
			}
		}
	}

	/* toolbar keyboard: one tab stop, arrow keys move between buttons (WAI-ARIA toolbar) */
	let bar: HTMLDivElement | undefined = $state();
	let styleOpen = $state(false);
	let moreOpen = $state(false);
	let insertOpen = $state(false);
	/** Escape closes an open menu only (a dialog around the editor stays open). */
	function menuEscape(e: KeyboardEvent, close: () => void, isOpen: boolean) {
		if (e.key !== 'Escape' || !isOpen) return;
		e.stopPropagation();
		close();
		((e.currentTarget as HTMLElement).querySelector('button[aria-haspopup]') as HTMLButtonElement | null)?.focus();
	}
	let barIndex = 0;
	const barButtons = () => (bar ? [...bar.querySelectorAll<HTMLButtonElement>('button[data-tb], [data-tb-menu] button[aria-haspopup]')] : []);
	function syncTabStops() {
		const bs = barButtons();
		if (barIndex >= bs.length) barIndex = 0;
		bs.forEach((b, i) => (b.tabIndex = i === barIndex ? 0 : -1));
	}
	$effect(() => {
		if (bar && tab === 'write') syncTabStops();
	});
	function onBarKey(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
		const bs = barButtons();
		const i = bs.indexOf(document.activeElement as HTMLButtonElement);
		if (i < 0) return;
		e.preventDefault();
		barIndex = e.key === 'Home' ? 0 : e.key === 'End' ? bs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length;
		syncTabStops();
		bs[barIndex]!.focus();
	}
	const keep = (e: MouseEvent) => e.preventDefault();

	const PANELS: { kind: PanelKind; name: string; icon: typeof Info }[] = [
		{ kind: 'info', name: 'Info panel', icon: Info },
		{ kind: 'note', name: 'Note panel', icon: StickyNote },
		{ kind: 'success', name: 'Success panel', icon: CircleCheck },
		{ kind: 'warning', name: 'Warning panel', icon: TriangleAlert },
		{ kind: 'error', name: 'Error panel', icon: CircleX }
	];
</script>

{#snippet tb(name: string, keys: string, icon: typeof Bold, run: () => void)}
	{@const Icon = icon}
	<button type="button" data-tb class="icon-btn size-7" aria-label={name} title={keys ? `${name} (${keys})` : name} onmousedown={keep} onclick={run}>
		<Icon size={16} aria-hidden="true" />
	</button>
{/snippet}

<div class="rounded-sm border border-line-strong bg-raised">
	<div class="flex flex-wrap items-center gap-1 border-b border-line px-1 pt-1">
		<div class="flex gap-1" role="tablist">
			<button type="button" role="tab" aria-selected={tab === 'write'} class="rounded-t-sm px-2 py-1 text-sm {tab === 'write' ? 'bg-sunken font-semibold' : 'text-muted'}" onclick={() => (tab = 'write')}>Write</button>
			<button type="button" role="tab" aria-selected={tab === 'preview'} class="rounded-t-sm px-2 py-1 text-sm {tab === 'preview' ? 'bg-sunken font-semibold' : 'text-muted'}" onclick={preview}>Preview</button>
		</div>
	</div>
	{#if tab === 'write'}
		<!-- svelte-ignore a11y_interactive_supports_focus -->
		<div bind:this={bar} class="flex flex-wrap items-center gap-0.5 border-b border-line px-1 py-0.5" role="toolbar" aria-label="Formatting" tabindex="-1" onkeydown={onBarKey}>
			<div data-tb-menu onkeydown={(e) => menuEscape(e, () => (styleOpen = false), styleOpen)} role="none">
				<Menu bind:open={styleOpen} label="Text styles" triggerClass="flex h-7 items-center gap-1 rounded-sm px-1.5 text-sm hover:bg-hover" width="w-60">
					{#snippet trigger()}<span class="max-sm:sr-only">{STYLES[curHeading]!.name}</span><span class="sm:hidden" aria-hidden="true">Aa</span><ChevronDown size={14} aria-hidden="true" />{/snippet}
					{#snippet children(close)}
						{#each STYLES as st (st.n)}
							<button
								type="button"
								role="menuitemradio"
								aria-checked={curHeading === st.n}
								class="menu-item justify-between"
								onmousedown={keep}
								onclick={() => {
									close();
									apply((s) => setHeading(s, st.n));
								}}
							>
								<span class={st.n ? 'font-semibold' : ''}>{st.name}</span><span class="text-xs text-muted">{mod}{alt}{st.n}</span>
							</button>
						{/each}
					{/snippet}
				</Menu>
			</div>
			<span class="mx-0.5 h-5 w-px bg-line" aria-hidden="true"></span>
			{@render tb('Bold', `${mod}B`, Bold, () => apply((s) => toggleMark(s, 'bold')))}
			{@render tb('Italic', `${mod}I`, Italic, () => apply((s) => toggleMark(s, 'italic')))}
			<div data-tb-menu onkeydown={(e) => menuEscape(e, () => (moreOpen = false), moreOpen)} role="none">
				<Menu bind:open={moreOpen} label="More formatting" triggerClass="icon-btn size-7" width="w-56">
					{#snippet trigger()}<Ellipsis size={16} aria-hidden="true" />{/snippet}
					{#snippet children(close)}
						<button type="button" role="menuitem" class="menu-item justify-between" onmousedown={keep} onclick={() => { close(); apply((s) => toggleMark(s, 'strike')); }}><span class="flex items-center gap-2"><Strikethrough size={14} aria-hidden="true" />Strikethrough</span><span class="text-xs text-muted">{mod}{shift}X</span></button>
						<button type="button" role="menuitem" class="menu-item justify-between" onmousedown={keep} onclick={() => { close(); apply((s) => toggleMark(s, 'code')); }}><span class="flex items-center gap-2"><Code size={14} aria-hidden="true" />Inline code</span><span class="text-xs text-muted">{mod}E</span></button>
						<button type="button" role="menuitem" class="menu-item justify-between" onmousedown={keep} onclick={() => { close(); apply(toggleQuote); }}><span class="flex items-center gap-2"><Quote size={14} aria-hidden="true" />Quote</span><span class="text-xs text-muted">{mod}{shift}.</span></button>
						<p class="px-3 py-1 text-xs text-muted">Text colour is not available: GitHub removes colours from Markdown.</p>
					{/snippet}
				</Menu>
			</div>
			<span class="mx-0.5 h-5 w-px bg-line" aria-hidden="true"></span>
			{@render tb('Bulleted list', `${mod}${shift}8`, List, () => apply((s) => toggleList(s, 'bullet')))}
			{@render tb('Numbered list', `${mod}${shift}7`, ListOrdered, () => apply((s) => toggleList(s, 'number')))}
			{@render tb('Task list', `${mod}${shift}9`, ListTodo, () => apply((s) => toggleList(s, 'task')))}
			<span class="mx-0.5 h-5 w-px bg-line" aria-hidden="true"></span>
			{@render tb('Link', `${mod}K`, Link, () => apply((s) => insertLink(s)))}
			{@render tb('Code block', `${mod}${alt}${shift}C`, SquareCode, () => apply((s) => insertCodeBlock(s)))}
			{@render tb('Emoji', '', Smile, () => (popup === 'emoji' ? closePopup() : openPopup('emoji')))}
			<div data-tb-menu onkeydown={(e) => menuEscape(e, () => (insertOpen = false), insertOpen)} role="none">
				<Menu bind:open={insertOpen} label="Insert" triggerClass="flex h-7 items-center gap-0.5 rounded-sm px-1 text-sm hover:bg-hover" width="w-60">
					{#snippet trigger()}<Plus size={16} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" />{/snippet}
					{#snippet children(close)}
						{@const ins = (fn: (s: Sel) => Sel) => () => { close(); apply(fn); }}
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => insertTable(s))}><Table size={14} aria-hidden="true" />Table</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => insertCodeBlock(s))}><SquareCode size={14} aria-hidden="true" />Code block</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins(toggleQuote)}><Quote size={14} aria-hidden="true" />Quote</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins(insertDivider)}><Minus size={14} aria-hidden="true" />Divider</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => insertDetails(s))}><ChevronRight size={14} aria-hidden="true" />Collapsible section</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => toggleList(s, 'task'))}><ListTodo size={14} aria-hidden="true" />Task item</button>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => insertInline(s, isoDate()))}><Calendar size={14} aria-hidden="true" />Date (today)</button>
						<button
							type="button"
							role="menuitem"
							class="menu-item"
							onmousedown={keep}
							onclick={() => {
								close();
								apply(insertMentionTrigger);
								onInput();
							}}><AtSign size={14} aria-hidden="true" />Mention</button
						>
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={() => { close(); openPopup('item'); }}><Hash size={14} aria-hidden="true" />Work item…</button>
						<hr class="my-1 border-line" />
						{#each PANELS as p (p.kind)}
							{@const Icon = p.icon}
							<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins((s) => insertPanel(s, p.kind))}><Icon size={14} aria-hidden="true" />{p.name}</button>
						{/each}
						<button type="button" role="menuitem" class="menu-item" onmousedown={keep} onclick={ins(insertDecision)}><Lightbulb size={14} aria-hidden="true" />Decision</button>
					{/snippet}
				</Menu>
			</div>
			<span class="ml-auto"></span>
			{@render tb('Undo', `${mod}Z`, Undo2, () => history('undo'))}
			{@render tb('Redo', isMac ? `${mod}${shift}Z` : `${mod}Y`, Redo2, () => history('redo'))}
		</div>
		{#if popup}
			<div class="border-b border-line p-2" role="group" aria-label={popup === 'emoji' ? 'Emoji' : 'Insert a work item'}>
				<input
					bind:this={popupInput}
					class="input"
					aria-label={popup === 'emoji' ? 'Search emoji' : 'Find a work item by key or title'}
					placeholder={popup === 'emoji' ? 'Search emoji' : 'Key or title'}
					bind:value={popupQ}
					onkeydown={onPopupKey}
				/>
				{#if popup === 'emoji'}
					<div class="mt-2 flex flex-wrap gap-0.5">
						{#each emojis as em (em.e)}
							<button type="button" class="icon-btn size-8 text-lg" aria-label={em.n.split(' ')[0]} title={em.n} onmousedown={keep} onclick={() => insertAndClose(em.e)}>{em.e}</button>
						{:else}
							<p class="text-sm text-muted">No emoji match.</p>
						{/each}
					</div>
				{:else}
					<ul class="mt-1" aria-label="Work items">
						{#each itemHits as it (it.id)}
							<li><button type="button" class="menu-item" onmousedown={keep} onclick={() => insertAndClose(it.key)}><span class="font-semibold">{it.key}</span><span class="truncate text-muted">{it.title}</span></button></li>
						{:else}
							<li class="px-2 py-1 text-sm text-muted">{popupQ.trim() ? 'No match. Press Enter to insert a typed key like APP-12.' : 'Type a key or title.'}</li>
						{/each}
					</ul>
				{/if}
				<button type="button" class="mt-1 text-sm text-link hover:underline" onclick={closePopup}>Close</button>
			</div>
		{/if}
		<div class="relative">
			<textarea
				bind:this={ta}
				class="block w-full resize-y bg-transparent p-2 text-base outline-none"
				{rows}
				{placeholder}
				aria-label={label}
				bind:value
				oninput={onInput}
				onkeydown={onKey}
				onkeyup={(e) => (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') && onInput()}
				onclick={onInput}
				use:pasteUpload={paste ?? { itemId: null }}
			></textarea>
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
