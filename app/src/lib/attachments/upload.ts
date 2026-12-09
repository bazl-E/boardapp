import { blockedReason, limitForName, sniffBlocked, type UploadedAttachment } from '@boardapp/shared/attachments';
import { forgetCover } from '../board/covers';

/**
 * Attachment upload client. Sends the raw file to `POST /api/items/:iid/attachments?name=` with progress
 * (XMLHttpRequest: fetch has no upload progress). The same checks as the Worker run first, so a refused file
 * fails fast without sending megabytes.
 */

/** TanStack Query key of an item's attachment list (AttachmentList reads it; invalidate after uploads elsewhere). */
export const attachmentsKey = (itemId: string) => ['attachments', itemId] as const;

export type UploadErrorCode = 'too_large' | 'unsupported_type' | 'empty' | 'repo_empty' | 'forbidden' | 'network' | 'aborted' | 'http';

export class UploadError extends Error {
	constructor(
		public code: UploadErrorCode,
		message: string,
		public status?: number
	) {
		super(message);
		this.name = 'UploadError';
	}
}

export interface UploadRequest {
	url: string;
	method: 'POST';
	headers: Record<string, string>;
	body: Blob;
}
export interface UploadResponse {
	status: number;
	text: string;
}
/** Sends one upload; calls onProgress(loaded, total) while the body goes out. */
export type UploadTransport = (req: UploadRequest, onProgress: (loaded: number, total: number) => void, signal?: AbortSignal) => Promise<UploadResponse>;

export const xhrTransport: UploadTransport = (req, onProgress, signal) =>
	new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open(req.method, req.url);
		xhr.withCredentials = true;
		for (const [k, v] of Object.entries(req.headers)) xhr.setRequestHeader(k, v);
		xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : req.body.size);
		xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
		xhr.onerror = () => reject(new UploadError('network', 'The upload failed. Check your connection and try again.'));
		xhr.onabort = () => reject(new UploadError('aborted', 'Upload cancelled'));
		if (signal) {
			if (signal.aborted) return xhr.abort();
			signal.addEventListener('abort', () => xhr.abort(), { once: true });
		}
		xhr.send(req.body);
	});

let transport: UploadTransport = xhrTransport;
/** Swap the transport (mock mode, tests). Returns the previous one. */
export function setUploadTransport(t: UploadTransport): UploadTransport {
	const prev = transport;
	transport = t;
	return prev;
}

const MB = 1024 * 1024;
export function formatBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < MB) return `${Math.round(n / 1024)} KB`;
	return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
}

/** Name, type and size checks (no reading). Null when the file may be sent. */
export function checkFile(file: { name: string; size: number; type?: string }): UploadError | null {
	const why = blockedReason(file.name, file.type || null);
	if (why) return new UploadError('unsupported_type', why);
	if (file.size === 0) return new UploadError('empty', `${file.name} is empty`);
	const max = limitForName(file.name);
	if (file.size > max) return new UploadError('too_large', `${file.name} is ${formatBytes(file.size)}; the limit is ${formatBytes(max)}${max < 25 * MB ? ' (videos up to 25 MB)' : ''}`);
	return null;
}

/** Content check on the first KB (HTML, SVG, scripts, executables), like the Worker's. */
export async function sniffFile(file: Blob): Promise<UploadError | null> {
	const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
	const why = sniffBlocked(head);
	return why ? new UploadError('unsupported_type', why) : null;
}

/** Clipboard images arrive as `image.png`: give them a unique, readable name. */
export function nameForPasted(file: File, now = new Date()): string {
	if (file.name && !/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file.name;
	const ext = (/^image\/(png|jpeg|gif|webp)$/.exec(file.type)?.[1] ?? 'png').replace('jpeg', 'jpg');
	const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
	return `pasted-image-${stamp}.${ext}`;
}

export interface UploadOptions {
	/** Space id (optional, for live hints). */
	sid?: string;
	/** 0..1 */
	onProgress?: (fraction: number, loaded: number, total: number) => void;
	signal?: AbortSignal;
	/** Upload under this name instead of file.name. */
	name?: string;
	base?: string;
}

/** Uploads one file to an item. Throws UploadError. The result may carry a `warning` to show the person. */
export async function uploadAttachment(itemId: string, file: Blob & { name?: string }, opts: UploadOptions = {}): Promise<UploadedAttachment> {
	const name = opts.name ?? file.name ?? 'file';
	const pre = checkFile({ name, size: file.size, type: file.type }) ?? (await sniffFile(file));
	if (pre) throw pre;
	const q = new URLSearchParams({ name });
	if (opts.sid) q.set('sid', opts.sid);
	const req: UploadRequest = {
		url: `${opts.base ?? '/api'}/items/${encodeURIComponent(itemId)}/attachments?${q}`,
		method: 'POST',
		headers: { 'x-boardapp': '1', accept: 'application/json', 'content-type': file.type || 'application/octet-stream' },
		body: file
	};
	opts.onProgress?.(0, 0, file.size);
	const res = await transport(req, (loaded, total) => opts.onProgress?.(total ? Math.min(1, loaded / total) : 0, loaded, total), opts.signal);
	if (res.status >= 200 && res.status < 300) {
		opts.onProgress?.(1, file.size, file.size);
		const uploaded = JSON.parse(res.text) as UploadedAttachment;
		// The card cover is the first image attachment: a new image may become it.
		if ((file.type || '').startsWith('image/')) forgetCover(itemId);
		return uploaded;
	}
	let message = `Upload failed (${res.status})`;
	let code: UploadErrorCode = 'http';
	try {
		const j = JSON.parse(res.text) as { error?: { code?: string; message?: string } };
		if (j.error?.message) message = j.error.message;
		if (j.error?.code === 'too_large' || j.error?.code === 'unsupported_type' || j.error?.code === 'repo_empty') code = j.error.code;
	} catch {
		/* not JSON */
	}
	if (res.status === 413) code = 'too_large';
	if (res.status === 415) code = 'unsupported_type';
	if (res.status === 403) {
		code = 'forbidden';
		if (!/write access/.test(message)) message = 'You need write access to the repository to attach files';
	}
	throw new UploadError(code, message, res.status);
}

export interface BatchResult {
	ok: { file: File; attachment: UploadedAttachment }[];
	failed: { file: File; error: UploadError }[];
}

/** Uploads several files one after another (each is a GitHub commit on the same branch, so not in parallel). */
export async function uploadFiles(
	itemId: string,
	files: File[],
	opts: Omit<UploadOptions, 'onProgress' | 'name'> & {
		onFileProgress?: (file: File, fraction: number) => void;
		onFileDone?: (file: File, result: { attachment?: UploadedAttachment; error?: UploadError }) => void;
	} = {}
): Promise<BatchResult> {
	const out: BatchResult = { ok: [], failed: [] };
	for (const file of files) {
		try {
			const attachment = await uploadAttachment(itemId, file, { ...opts, onProgress: (f) => opts.onFileProgress?.(file, f) });
			out.ok.push({ file, attachment });
			opts.onFileDone?.(file, { attachment });
		} catch (e) {
			const error = e instanceof UploadError ? e : new UploadError('network', (e as Error).message);
			out.failed.push({ file, error });
			opts.onFileDone?.(file, { error });
			// An empty repository refuses every file: stop instead of repeating the same error.
			if (error.code === 'aborted' || error.code === 'repo_empty') break;
		}
	}
	return out;
}
