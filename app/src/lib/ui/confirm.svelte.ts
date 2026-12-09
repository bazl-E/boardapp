// In-app confirmation dialog. Use this instead of the browser's confirm(): some embedded browsers block
// native dialogs (confirm() then returns false at once), which silently cancelled actions like Delete sprint.
// ConfirmDialog.svelte is mounted once in the root layout and renders whatever is pending here.

export interface ConfirmOptions {
	title: string;
	message?: string;
	confirmLabel?: string;
	cancelLabel?: string;
	tone?: 'danger' | 'default';
}

export interface PendingConfirm extends Required<Omit<ConfirmOptions, 'message'>> {
	message: string;
	resolve: (ok: boolean) => void;
}

export const confirmState = $state<{ current: PendingConfirm | null }>({ current: null });

/** Ask the person to confirm. Resolves true on confirm, false on cancel, Escape or a backdrop click. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
	// A second request replaces an open one; the first counts as cancelled.
	confirmState.current?.resolve(false);
	return new Promise<boolean>((resolve) => {
		confirmState.current = {
			title: opts.title,
			message: opts.message ?? '',
			confirmLabel: opts.confirmLabel ?? 'Confirm',
			cancelLabel: opts.cancelLabel ?? 'Cancel',
			tone: opts.tone ?? 'default',
			resolve
		};
	});
}

/** Called by ConfirmDialog when the person answers. */
export function settleConfirm(ok: boolean) {
	const p = confirmState.current;
	if (!p) return;
	confirmState.current = null;
	p.resolve(ok);
}
