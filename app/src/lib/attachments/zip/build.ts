import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import { entryName, shouldDeflate, uniqueNames } from './names';

export interface ZipSource {
	name: string;
	/** Where to fetch the file (the Worker proxy URL, sent with the session cookie). */
	url: string;
	type?: string;
	size?: number;
}

export interface ZipProgress {
	/** 1-based number of the file being prepared. */
	index: number;
	total: number;
	name: string;
}

export interface BuildZipOptions {
	signal?: AbortSignal;
	onProgress?: (p: ZipProgress) => void;
	/** Injected for tests; defaults to the global fetch with credentials. */
	fetchFile?: (url: string, signal?: AbortSignal) => Promise<Response>;
}

export interface BuiltZip {
	blob: Blob;
	/** Files that could not be fetched, with the reason; also listed in failed-files.txt inside the zip. */
	failed: { name: string; reason: string }[];
	added: number;
}

export const FAILED_LIST_NAME = 'failed-files.txt';

/**
 * Mock mode keeps uploads in memory as blob: URLs. The CSP's connect-src does not (and must not) allow blob:, so the
 * attachment mock hands its files over here and the zip reads them directly instead of fetching the URL.
 */
let localFile: ((url: string) => Blob | undefined) | null = null;
export function setLocalFileReader(fn: ((url: string) => Blob | undefined) | null): void {
	localFile = fn;
}

function defaultFetchFile(url: string, signal?: AbortSignal): Promise<Response> {
	if (localFile && url.startsWith('blob:')) {
		const b = localFile(url);
		return b ? Promise.resolve(new Response(b)) : Promise.reject(new Error('the file is no longer available'));
	}
	return fetch(url, { credentials: 'include', signal });
}

function abortError(): Error {
	return new DOMException('The download was cancelled', 'AbortError');
}

/** Reads a response body chunk by chunk (so a failure part way leaves nothing half-written in the zip). */
async function readChunks(res: Response, signal?: AbortSignal): Promise<Uint8Array[]> {
	if (!res.body) return [new Uint8Array(await res.arrayBuffer())];
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	for (;;) {
		if (signal?.aborted) {
			await reader.cancel().catch(() => {});
			throw abortError();
		}
		const { done, value } = await reader.read();
		if (done) return chunks;
		if (value?.length) chunks.push(value);
	}
}

/**
 * Builds one zip of `sources` in the browser: files are fetched one after another, media is stored and text
 * is deflated, and the archive is written out in chunks (no single giant buffer). A file that fails is skipped
 * and listed in `failed-files.txt`. Rejects with an AbortError when `signal` aborts.
 */
export async function buildZip(sources: ZipSource[], opts: BuildZipOptions = {}): Promise<BuiltZip> {
	const { signal, onProgress } = opts;
	const fetchFile = opts.fetchFile ?? defaultFetchFile;
	const reserved = sources.length > 0 ? [FAILED_LIST_NAME] : [];
	const names = uniqueNames([...reserved, ...sources.map((s) => entryName(s.name))]).slice(reserved.length);

	const parts: Uint8Array[] = [];
	let zipError: Error | null = null;
	let finished = false;
	const zip = new Zip((err, chunk, final) => {
		if (err) zipError = err;
		else {
			if (chunk.length) parts.push(chunk);
			if (final) finished = true;
		}
	});

	const failed: BuiltZip['failed'] = [];
	let added = 0;
	for (let i = 0; i < sources.length; i++) {
		if (signal?.aborted) throw abortError();
		const src = sources[i]!;
		const name = names[i]!;
		onProgress?.({ index: i + 1, total: sources.length, name });
		let chunks: Uint8Array[];
		try {
			const res = await fetchFile(src.url, signal);
			if (!res.ok) throw new Error(`the server answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`);
			chunks = await readChunks(res, signal);
		} catch (e) {
			if (signal?.aborted || (e as Error).name === 'AbortError') throw abortError();
			failed.push({ name, reason: (e as Error).message || 'could not be fetched' });
			continue;
		}
		const entry = shouldDeflate(name, src.type) ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
		zip.add(entry);
		if (!chunks.length) entry.push(new Uint8Array(0), true);
		chunks.forEach((c, k) => entry.push(c, k === chunks.length - 1));
		added++;
		if (zipError) throw zipError;
	}

	if (failed.length) {
		const text =
			`These files could not be added to the zip:\n\n` + failed.map((f) => `${f.name}: ${f.reason}`).join('\n') + '\n';
		const entry = new ZipDeflate(FAILED_LIST_NAME, { level: 6 });
		zip.add(entry);
		entry.push(strToU8(text), true);
	}
	zip.end();
	if (zipError) throw zipError;
	if (!finished) throw new Error('The zip could not be finished');
	return { blob: new Blob(parts as BlobPart[], { type: 'application/zip' }), failed, added };
}

/** Hands a blob to the browser as a download. */
export function saveBlob(blob: Blob, fileName: string): void {
	const href = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = href;
	link.download = fileName;
	link.style.display = 'none';
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(href), 30_000);
}
