<script lang="ts">
	import { dismiss, toasts } from '#lib/toast.svelte.js';
	import { CircleAlert, CircleCheck, Info, X } from '@lucide/svelte';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { motionMs, MOTION_MS, rise } from '#lib/ui/motion.js';
</script>

<div class="z-toast pointer-events-none fixed bottom-4 left-4 flex w-[min(380px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
	{#each toasts as t (t.id)}
		<!-- Rises in from the bottom edge and sinks out the same way; the rest of the stack slides to its new place. -->
		<div
			transition:rise
			animate:flip={{ duration: motionMs(MOTION_MS.base, false), easing: cubicOut }}
			class="pointer-events-auto flex items-start gap-2 rounded-md bg-inverse-bg px-3 py-2.5 text-base text-inverse-text shadow-overlay"
			role={t.kind === 'error' ? 'alert' : 'status'}
		>
			<span class="mt-0.5 shrink-0">
				{#if t.kind === 'error'}<CircleAlert size={16} />{:else if t.kind === 'success'}<CircleCheck size={16} />{:else}<Info size={16} />{/if}
			</span>
			<span class="flex-1">{t.text}</span>
			{#if t.action}
				<button
					class="font-semibold text-inverse-link hover:underline"
					onclick={() => {
						t.action?.run();
						dismiss(t.id);
					}}>{t.action.label}</button
				>
			{/if}
			<button class="text-inverse-muted hover:text-inverse-text" aria-label="Dismiss" onclick={() => dismiss(t.id)}><X size={16} /></button>
		</div>
	{/each}
</div>
