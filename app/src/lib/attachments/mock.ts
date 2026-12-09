import { blockedReason, limitForName, safeFileName, sniffBlocked, toAttachment, type Attachment } from '@boardapp/shared/attachments';
import { MockError } from '../mock/mockServer';
import { setUploadTransport, type UploadTransport } from './upload';
import { setLocalFileReader } from './zip/build';

/**
 * Attachments in mock mode (`?mock=1`). Wire it up next to the MockServer:
 *
 *   import { installAttachmentMock } from '#lib/attachments/mock.js';
 *   if (mockServer) installAttachmentMock(mockServer);
 *
 * It adds the attachment routes to `server.routes` (list, delete, and a JSON upload stub) and swaps the upload
 * transport so real files are kept in memory as blob: URLs (thumbnails and the video player work offline).
 */

type Handler = (i: { params: Record<string, string>; query: Record<string, string>; body: unknown }) => unknown;
interface ServerLike {
	routes: Record<string, Handler>;
	signedIn?: boolean;
	/** The attachment store (e2e tests reach it through `window.__mock.attachments`). */
	attachments?: MockAttachments;
}

/** MockError, so the mock fetch answers with the right status and code. */
const MockErr = MockError;

export class MockAttachments {
	byItem = new Map<string, Attachment[]>();
	/** Item ids the mock user may not change (tests of the read-only path). */
	readOnly = new Set<string>();
	/** Uploaded bytes by blob: URL, read by the zip download (it may not fetch blob: URLs). */
	files = new Map<string, Blob>();

	list(itemId: string): Attachment[] {
		return this.byItem.get(itemId) ?? [];
	}

	add(itemId: string, name: string, size: number, url?: string): Attachment {
		const file = `${crypto.randomUUID()}-${safeFileName(name)}`;
		const n = Number(/(\d+)$/.exec(itemId)?.[1] ?? 1);
		const a = toAttachment('mock', 'repo', n, file, size);
		const out = url ? { ...a, url } : a;
		this.byItem.set(itemId, [...this.list(itemId), out]);
		return out;
	}

	remove(itemId: string, id: string): boolean {
		const list = this.list(itemId);
		const a = list.find((x) => x.id === id);
		if (!a) return false;
		if (a.url.startsWith('blob:')) {
			this.files.delete(a.url);
			try {
				URL.revokeObjectURL(a.url);
			} catch {
				/* not a browser */
			}
		}
		this.byItem.set(itemId, list.filter((x) => x.id !== id));
		return true;
	}

	/** Same checks as the Worker; throws MockErr. */
	check(itemId: string, name: string, size: number, type: string | null, head?: Uint8Array): void {
		if (this.readOnly.has(itemId)) throw new MockErr(403, 'forbidden', 'You need write access to the repository to change attachments');
		const why = blockedReason(name, type) ?? (head ? sniffBlocked(head) : null);
		if (why) throw new MockErr(415, 'unsupported_type', why);
		if (size === 0) throw new MockErr(400, 'invalid', 'The file is empty');
		if (size > limitForName(name)) throw new MockErr(413, 'too_large', 'This file is too large');
	}

	/** Upload transport: keeps the file as a blob: URL and reports progress in a few steps. */
	transport: UploadTransport = async (req, onProgress) => {
		const u = new URL(req.url, 'http://mock.local');
		const itemId = decodeURIComponent(/\/items\/([^/]+)\/attachments$/.exec(u.pathname)?.[1] ?? '');
		const name = u.searchParams.get('name') ?? 'file';
		const size = req.body.size;
		for (const f of [0.25, 0.6, 1]) {
			await new Promise((r) => setTimeout(r, 30));
			onProgress(Math.round(size * f), size);
		}
		try {
			const head = new Uint8Array(await req.body.slice(0, 1024).arrayBuffer());
			this.check(itemId, name, size, req.headers['content-type'] ?? null, head);
			let url: string | undefined;
			try {
				url = URL.createObjectURL(req.body);
				this.files.set(url, req.body);
			} catch {
				url = undefined;
			}
			return { status: 200, text: JSON.stringify(this.add(itemId, name, size, url)) };
		} catch (e) {
			const err = e instanceof MockError ? e : new MockError(500, 'internal', (e as Error).message);
			return { status: err.status, text: JSON.stringify({ error: { code: err.code, message: err.message } }) };
		}
	};

	routes(): Record<string, Handler> {
		return {
			'GET /items/:iid/attachments': ({ params }) => ({ attachments: this.list(params.iid!) }),
			'DELETE /items/:iid/attachments/:id': ({ params }) => {
				if (this.readOnly.has(params.iid!)) throw new MockErr(403, 'forbidden', 'You need write access to the repository to change attachments');
				if (!this.remove(params.iid!, params.id!)) throw new MockErr(404, 'not_found', 'Attachment not found');
				return null;
			},
			// The JSON mock fetch cannot carry file bytes; uploads go through `transport`. This stub records a name only.
			'POST /items/:iid/attachments': ({ params, query }) => {
				const name = query.name ?? 'file.txt';
				this.check(params.iid!, name, 1, null);
				return this.add(params.iid!, name, 1);
			}
		};
	}
}

/** Adds the routes to a MockServer-like object and installs the upload transport. Returns the store. */
export function installAttachmentMock(server: ServerLike, store = new MockAttachments()): MockAttachments {
	const routes = store.routes();
	for (const [k, h] of Object.entries(routes)) {
		server.routes[k] = h;
	}
	setUploadTransport(store.transport);
	setLocalFileReader((url) => store.files.get(url));
	server.attachments = store;
	return store;
}
