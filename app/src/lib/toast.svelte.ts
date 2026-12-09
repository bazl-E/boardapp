import { ApiRequestError } from '@boardapp/shared/api';

export interface Toast {
	id: number;
	kind: 'info' | 'success' | 'error';
	text: string;
	action?: { label: string; run: () => void };
}

let next = 1;
export const toasts = $state<Toast[]>([]);

export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ms = 5000) {
	const id = next++;
	toasts.push({ id, kind, text, action });
	if (toasts.length > 4) toasts.splice(0, toasts.length - 4);
	setTimeout(() => dismiss(id), kind === 'error' ? ms * 1.6 : ms);
	return id;
}

export function dismiss(id: number) {
	const i = toasts.findIndex((t) => t.id === id);
	if (i >= 0) toasts.splice(i, 1);
}

export function errorText(e: unknown): string {
	if (e instanceof ApiRequestError) {
		if (e.status === 0 || e.code === 'network') return 'You seem to be offline. Try again when you are back.';
		if (e.code === 'rate_limited') return `GitHub asked us to slow down. Try again in ${e.retryAfter ?? 60} seconds.`;
		// Our own API limit (120 requests a minute per session).
		if (e.status === 429) return `That was a lot of requests in a short time. Please wait ${e.retryAfter ?? 60} seconds and try again.`;
		return e.message || `Request failed (${e.status})`;
	}
	if (e instanceof TypeError) return 'Could not reach the server. Check your connection and try again.';
	if (e instanceof Error) return e.message;
	return 'Something went wrong';
}

export function toastError(e: unknown, prefix?: string) {
	toast(prefix ? `${prefix}: ${errorText(e)}` : errorText(e), 'error');
}
