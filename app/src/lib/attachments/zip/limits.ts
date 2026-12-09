/** Above this total, ask before building the zip (it is built in the browser's memory). */
export const ZIP_WARN_BYTES = 200 * 1024 * 1024;
/** Above this total, refuse: the tab could run out of memory. */
export const ZIP_MAX_BYTES = 1024 * 1024 * 1024;

export type SizeCheck = { kind: 'ok' } | { kind: 'warn'; message: string } | { kind: 'refuse'; message: string };

function mb(bytes: number): string {
	return bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.round(bytes / 1024 / 1024)} MB`;
}

/** Whether a zip of `sizes` may be built straight away, needs a confirmation, or is too large. */
export function checkZipSize(sizes: number[]): SizeCheck {
	const total = sizes.reduce((s, n) => s + (Number.isFinite(n) && n > 0 ? n : 0), 0);
	if (total > ZIP_MAX_BYTES) {
		return {
			kind: 'refuse',
			message: `These attachments add up to ${mb(total)}, over the 1 GB limit for one download. Download the files one by one instead.`
		};
	}
	if (total > ZIP_WARN_BYTES) {
		return { kind: 'warn', message: `These attachments add up to ${mb(total)}. Download them all as one zip?` };
	}
	return { kind: 'ok' };
}
