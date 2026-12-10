<script lang="ts">
	import type { Snippet } from 'svelte';
	import { X } from '@lucide/svelte';

	let {
		open = $bindable(false),
		title,
		children,
		footer,
		width = 'max-w-lg',
		onclose
	}: { open?: boolean; title: string; children: Snippet; footer?: Snippet; width?: string; onclose?: () => void } = $props();

	let box: HTMLDivElement | undefined = $state();
	let prev: Element | null = null;

	function close() {
		open = false;
		onclose?.();
	}
	$effect(() => {
		if (open && box) {
			prev = document.activeElement;
			// A field marked autofocus wins; otherwise the first field in document order.
			const f =
				box.querySelector<HTMLElement>('[autofocus]') ??
				box.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])');
			f?.focus();
			return () => (prev as HTMLElement | null)?.focus?.();
		}
	});
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			close();
		}
		if (e.key === 'Tab' && box) {
			const f = [...box.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, textarea, select, [tabindex]:not([tabindex="-1"])')];
			if (!f.length) return;
			const first = f[0]!;
			const last = f[f.length - 1]!;
			if (e.shiftKey && document.activeElement === first) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first.focus();
			}
		}
	}
</script>

{#if open}
	<div class="motion-backdrop bg-overlay z-overlay fixed inset-0" aria-hidden="true" onclick={close}></div>
	<div class="z-modal pointer-events-none fixed inset-0 flex items-start justify-center p-4 pt-[8vh] max-md:p-0 max-md:pt-0">
		<div
			bind:this={box}
			role="dialog"
			aria-modal="true"
			aria-label={title}
			tabindex="-1"
			onkeydown={onKey}
			class="motion-modal pointer-events-auto flex max-h-[84vh] w-full flex-col rounded-lg bg-raised shadow-overlay max-md:h-full max-md:max-h-none max-md:rounded-none {width}"
		>
			<div class="flex items-center justify-between gap-2 px-6 pt-5 pb-3">
				<h2 class="text-lg">{title}</h2>
				<button type="button" data-close class="rounded-sm p-1 text-muted hover:bg-hover hover:text-fg" aria-label="Close" onclick={close}><X size={18} /></button>
			</div>
			<div class="min-h-0 flex-1 overflow-auto px-6 pb-4">{@render children()}</div>
			{#if footer}<div class="flex items-center justify-end gap-2 border-t border-line px-6 py-3">{@render footer()}</div>{/if}
		</div>
	</div>
{/if}
