/**
 * "Download all" for a work item's attachments: one zip built in the browser with fflate (the Worker's
 * free-plan CPU limit is too small to zip on the server). See DownloadAllButton.svelte for the UI.
 */
export { buildZip, saveBlob, FAILED_LIST_NAME, type BuiltZip, type ZipSource, type ZipProgress } from './build';
export { checkZipSize, ZIP_WARN_BYTES, ZIP_MAX_BYTES, type SizeCheck } from './limits';
export { entryName, shouldDeflate, uniqueNames, zipFileName } from './names';

/** `APP` and `12` from a path like `/s/APP/item/12`, as `APP-12`; undefined elsewhere. */
export function itemKeyFromPath(path: string): string | undefined {
	const m = /\/s\/([^/]+)\/item\/(\d+)/.exec(path);
	return m ? `${decodeURIComponent(m[1]!)}-${m[2]}` : undefined;
}
