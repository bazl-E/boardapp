<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { confirmState, settleConfirm } from './confirm.svelte';

	// Mounted once in the root layout. Focus starts on the safe (Cancel) button, so Enter only confirms
	// when the person has moved focus to the confirm button. Escape and a backdrop click cancel.
	let cancelBtn: HTMLButtonElement | undefined = $state();
	const p = $derived(confirmState.current);
</script>

<AlertDialog.Root
	open={!!p}
	onOpenChange={(o) => {
		if (!o) settleConfirm(false);
	}}
>
	<AlertDialog.Portal>
		<AlertDialog.Overlay class="motion-backdrop bg-overlay fixed inset-0" style="z-index: calc(var(--ba-z-modal) + 5)" />
		<AlertDialog.Content
			data-testid="confirm-dialog"
			interactOutsideBehavior="close"
			class="motion-modal fixed top-[20vh] left-1/2 w-[calc(100%-32px)] max-w-md -translate-x-1/2 rounded-lg bg-raised shadow-overlay outline-none"
			style="z-index: calc(var(--ba-z-modal) + 6)"
			onOpenAutoFocus={(e) => {
				e.preventDefault();
				cancelBtn?.focus();
			}}
		>
			{#if p}
				<div class="px-6 pt-5 pb-4">
					<AlertDialog.Title class="text-lg">{p.title}</AlertDialog.Title>
					{#if p.message}<AlertDialog.Description class="mt-2 text-base text-muted">{p.message}</AlertDialog.Description>{/if}
				</div>
				<div class="flex items-center justify-end gap-2 px-6 pb-5">
					<button type="button" bind:this={cancelBtn} class="btn btn-subtle" onclick={() => settleConfirm(false)}>{p.cancelLabel}</button>
					<button
						type="button"
						class="btn {p.tone === 'danger' ? 'btn-danger' : 'btn-primary'}"
						onclick={() => settleConfirm(true)}>{p.confirmLabel}</button
					>
				</div>
			{/if}
		</AlertDialog.Content>
	</AlertDialog.Portal>
</AlertDialog.Root>
