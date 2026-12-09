import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type Attachment } from '@boardapp/shared';
import { checkFile, nameForPasted, setUploadTransport, uploadAttachment, uploadFiles, UploadError, xhrTransport, type UploadTransport } from '../src/lib/attachments/upload';
import { filesFromTransfer, insertAtCursor, insertUploads, placeholderFor, replacePlaceholder, type EditorAccess } from '../src/lib/attachments/pasteFiles';
import { DragTracker, dragHasFiles, droppedFiles } from '../src/lib/attachments/dropzone';
import { installAttachmentMock } from '../src/lib/attachments/mock';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const png = (name = 'shot.png') => new File([PNG], name, { type: 'image/png' });
const att = (name: string): Attachment => ({
	id: `0f8fad5b-d9cb-469f-a165-70867728950e-${name}`,
	name,
	size: 3,
	type: 'image/png',
	kind: 'image',
	url: `/api/attachments/acme/web/7/x-${name}`,
	githubUrl: `https://github.com/acme/web/blob/boardapp-attachments/items/7/x-${name}?raw=true`,
	markdown: `![${name}](https://github.com/acme/web/blob/boardapp-attachments/items/7/x-${name}?raw=true)`
});

let restore: UploadTransport | null = null;
afterEach(() => {
	if (restore) setUploadTransport(restore);
	restore = null;
});

describe('upload client', () => {
	it('sends the raw file with name, CSRF header and type, reports progress, returns the attachment', async () => {
		const seen: { url: string; headers: Record<string, string>; size: number }[] = [];
		const progress: number[] = [];
		restore = setUploadTransport(async (req, onProgress) => {
			seen.push({ url: req.url, headers: req.headers, size: req.body.size });
			onProgress(5, 11);
			onProgress(11, 11);
			return { status: 200, text: JSON.stringify(att('shot.png')) };
		});
		const a = await uploadAttachment('I_7', png(), { sid: 'S1', onProgress: (f) => progress.push(f) });
		expect(a.name).toBe('shot.png');
		expect(seen[0]!.url).toBe('/api/items/I_7/attachments?name=shot.png&sid=S1');
		expect(seen[0]!.headers).toMatchObject({ 'x-boardapp': '1', 'content-type': 'image/png' });
		expect(seen[0]!.size).toBe(PNG.length);
		expect(progress[0]).toBe(0);
		expect(progress).toContain(5 / 11);
		expect(progress.at(-1)).toBe(1);
	});

	it('refuses blocked, empty and oversized files before sending anything', async () => {
		const send = vi.fn();
		restore = setUploadTransport(send as unknown as UploadTransport);
		await expect(uploadAttachment('I', new File(['<p>x</p>'], 'a.html', { type: 'text/html' }))).rejects.toMatchObject({ code: 'unsupported_type' });
		await expect(uploadAttachment('I', new File(['<svg></svg>'], 'pic.png', { type: 'image/png' }))).rejects.toMatchObject({ code: 'unsupported_type' });
		await expect(uploadAttachment('I', new File([], 'a.png'))).rejects.toMatchObject({ code: 'empty' });
		expect(send).not.toHaveBeenCalled();
		expect(checkFile({ name: 'a.png', size: 11 * 1024 * 1024 })?.code).toBe('too_large');
		expect(checkFile({ name: 'a.png', size: 11 * 1024 * 1024 })?.message).toMatch(/limit is 10 MB \(videos up to 25 MB\)/);
		expect(checkFile({ name: 'a.mp4', size: 11 * 1024 * 1024 })).toBeNull();
		expect(checkFile({ name: 'a.mp4', size: 26 * 1024 * 1024 })?.code).toBe('too_large');
	});

	it('maps server errors (413, 415, 403, others) to UploadError codes with the server message', async () => {
		const answers = [
			{ status: 413, text: JSON.stringify({ error: { code: 'too_large', message: 'Too big' } }) },
			{ status: 415, text: JSON.stringify({ error: { code: 'unsupported_type', message: 'Nope' } }) },
			{ status: 403, text: JSON.stringify({ error: { code: 'forbidden', message: 'Not allowed' } }) },
			{ status: 502, text: 'gateway' }
		];
		restore = setUploadTransport(async () => answers.shift()!);
		await expect(uploadAttachment('I', png())).rejects.toMatchObject({ code: 'too_large', message: 'Too big', status: 413 });
		await expect(uploadAttachment('I', png())).rejects.toMatchObject({ code: 'unsupported_type', message: 'Nope' });
		await expect(uploadAttachment('I', png())).rejects.toMatchObject({ code: 'forbidden', message: /write access/ });
		await expect(uploadAttachment('I', png())).rejects.toMatchObject({ code: 'http', message: 'Upload failed (502)' });
	});

	it('an empty repository (409 repo_empty) stops the batch with the server message', async () => {
		const msg = 'This repository has no commits yet. Add a first commit (for example a README) and try again.';
		const send = vi.fn(async () => ({ status: 409, text: JSON.stringify({ error: { code: 'repo_empty', message: msg } }) }));
		restore = setUploadTransport(send);
		const r = await uploadFiles('I', [png('a.png'), png('b.png')]);
		expect(send).toHaveBeenCalledTimes(1);
		expect(r.failed[0]!.error).toMatchObject({ code: 'repo_empty', message: msg, status: 409 });
	});

	it('passes the default-branch warning through with the attachment', async () => {
		const warning = "Your repository's default branch is the attachments branch; change it in GitHub settings.";
		restore = setUploadTransport(async () => ({ status: 200, text: JSON.stringify({ ...att('shot.png'), warning }) }));
		const a = await uploadAttachment('I', png());
		expect(a.warning).toBe(warning);
		expect(a.name).toBe('shot.png');
	});

	it('uploads several files one after another and reports each', async () => {
		let inFlight = 0;
		let maxInFlight = 0;
		restore = setUploadTransport(async (req) => {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((r) => setTimeout(r, 5));
			inFlight--;
			const name = new URL(req.url, 'http://x').searchParams.get('name')!;
			return name === 'bad.png' ? { status: 502, text: '' } : { status: 200, text: JSON.stringify(att(name)) };
		});
		const done: string[] = [];
		const r = await uploadFiles('I', [png('a.png'), png('bad.png'), png('c.png')], { onFileDone: (f, x) => done.push(`${f.name}:${x.attachment ? 'ok' : 'err'}`) });
		expect(maxInFlight).toBe(1);
		expect(r.ok.map((o) => o.attachment.name)).toEqual(['a.png', 'c.png']);
		expect(r.failed.map((f) => f.file.name)).toEqual(['bad.png']);
		expect(done).toEqual(['a.png:ok', 'bad.png:err', 'c.png:ok']);
	});

	it('xhr transport sets credentials, headers and progress, and aborts with the signal', async () => {
		class FakeXHR {
			static last: FakeXHR;
			headers: Record<string, string> = {};
			upload: { onprogress?: (e: { loaded: number; total: number; lengthComputable: boolean }) => void } = {};
			withCredentials = false;
			status = 0;
			responseText = '';
			onload?: () => void;
			onabort?: () => void;
			onerror?: () => void;
			method = '';
			url = '';
			constructor() {
				FakeXHR.last = this;
			}
			open(m: string, u: string) {
				this.method = m;
				this.url = u;
			}
			setRequestHeader(k: string, v: string) {
				this.headers[k] = v;
			}
			send() {
				this.upload.onprogress?.({ loaded: 4, total: 8, lengthComputable: true });
			}
			abort() {
				this.onabort?.();
			}
		}
		vi.stubGlobal('XMLHttpRequest', FakeXHR);
		const progress: [number, number][] = [];
		const p = xhrTransport({ url: '/u', method: 'POST', headers: { 'x-boardapp': '1' }, body: new Blob(['12345678']) }, (l, t) => progress.push([l, t]));
		FakeXHR.last.status = 200;
		FakeXHR.last.responseText = '{}';
		FakeXHR.last.onload!();
		expect(await p).toEqual({ status: 200, text: '{}' });
		expect(FakeXHR.last.withCredentials).toBe(true);
		expect(FakeXHR.last.headers['x-boardapp']).toBe('1');
		expect(progress).toEqual([[4, 8]]);
		const ac = new AbortController();
		const p2 = xhrTransport({ url: '/u', method: 'POST', headers: {}, body: new Blob(['1']) }, () => {}, ac.signal);
		ac.abort();
		await expect(p2).rejects.toMatchObject({ code: 'aborted' });
		vi.unstubAllGlobals();
	});

	it('names pasted clipboard images', () => {
		const d = new Date('2026-12-09T10:11:12Z');
		expect(nameForPasted(new File([PNG], 'image.png', { type: 'image/png' }), d)).toBe('pasted-image-20261209-101112.png');
		expect(nameForPasted(new File([PNG], 'image.jpg', { type: 'image/jpeg' }), d)).toBe('pasted-image-20261209-101112.jpg');
		expect(nameForPasted(new File([PNG], 'diagram.png', { type: 'image/png' }), d)).toBe('diagram.png');
	});
});

/** A textarea stand-in. */
function editor(value: string, start = value.length, end = start): EditorAccess & { value: string; cursor: number } {
	const ed = {
		value,
		cursor: start,
		sel: [start, end] as [number, number],
		getValue: () => ed.value,
		setValue: (v: string) => void (ed.value = v),
		getSelection: () => ed.sel,
		setCursor: (p: number) => void (ed.cursor = p)
	};
	return ed;
}

describe('paste into a textarea', () => {
	it('inserts at the cursor on its own line', () => {
		expect(insertAtCursor('ab', 1, 1, 'X')).toEqual({ value: 'a\nX\nb', cursor: 3 });
		expect(insertAtCursor('', 0, 0, 'X')).toEqual({ value: 'X', cursor: 1 });
		expect(insertAtCursor('a\n', 2, 2, 'X')).toEqual({ value: 'a\nX', cursor: 3 });
		expect(insertAtCursor('hello world', 6, 11, 'X')).toEqual({ value: 'hello \nX', cursor: 8 });
	});

	it('replaces or removes a placeholder wherever it is now', () => {
		const ph = placeholderFor('a.png');
		expect(ph).toMatch(/^!\[Uploading a\.png\.\.\.\]\(uploading-/);
		expect(placeholderFor('a.png')).not.toBe(ph);
		expect(replacePlaceholder(`x\n${ph}\ny`, ph, 'MD')).toBe('x\nMD\ny');
		expect(replacePlaceholder(`x\n${ph}\ny`, ph, '')).toBe('x\ny');
		expect(replacePlaceholder(`x\n${ph}`, ph, '')).toBe('x');
		expect(replacePlaceholder('gone', ph, 'MD')).toBe('gone');
	});

	it('shows "Uploading..." then swaps in the Markdown, keeping text typed meanwhile', async () => {
		const ed = editor('Steps:\n', 7);
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const upload = vi.fn(async (_iid: string, _f: File, o: { name?: string }) => {
			await gate;
			return att(o.name!);
		});
		const p = insertUploads([png('image.png')], ed, { itemId: 'I_7', upload });
		await Promise.resolve();
		expect(ed.value).toMatch(/^Steps:\n!\[Uploading pasted-image-[\d-]+\.png\.\.\.\]\(uploading-[^)]+\)$/);
		expect(ed.cursor).toBe(ed.value.length);
		ed.value = 'Typed first. ' + ed.value + '\nand after';
		release();
		const done = await p;
		expect(done).toHaveLength(1);
		expect(ed.value).toMatch(/^Typed first\. Steps:\n!\[pasted-image-[\d-]+\.png\]\(https:\/\/github\.com\/acme\/web\/blob\/boardapp-attachments\/items\/7\/.+\)\nand after$/);
		expect(upload.mock.calls[0]![0]).toBe('I_7');
	});

	it('several files get one placeholder each; a failed one is removed and reported', async () => {
		const ed = editor('');
		const errors: string[] = [];
		const upload = async (_i: string, f: File) => {
			if (f.name === 'bad.png') throw new UploadError('too_large', 'Too big');
			return att(f.name);
		};
		await insertUploads([png('a.png'), png('bad.png'), png('c.png')], ed, { itemId: 'I', upload, onError: (f, e) => errors.push(`${f.name}:${e.code}`) });
		expect(ed.value).toBe(`${att('a.png').markdown}\n${att('c.png').markdown}`);
		expect(errors).toEqual(['bad.png:too_large']);
	});

	it('reads files from clipboard items, falling back to the file list', () => {
		const f = png();
		const items = [
			{ kind: 'string', getAsFile: () => null },
			{ kind: 'file', getAsFile: () => f }
		];
		expect(filesFromTransfer({ items: items as unknown as DataTransferItemList, files: [] as unknown as FileList })).toEqual([f]);
		expect(filesFromTransfer({ items: [] as unknown as DataTransferItemList, files: [f] as unknown as FileList })).toEqual([f]);
		expect(filesFromTransfer({ items: [{ kind: 'string', getAsFile: () => null }] as unknown as DataTransferItemList, files: [] as unknown as FileList })).toEqual([]);
		expect(filesFromTransfer(null)).toEqual([]);
	});
});

describe('dropzone logic', () => {
	const files = { types: ['Files'] };
	const text = { types: ['text/plain'] };

	it('only reacts to drags that carry files', () => {
		expect(dragHasFiles(files)).toBe(true);
		expect(dragHasFiles(text)).toBe(false);
		expect(dragHasFiles(null)).toBe(false);
	});

	it('keeps the highlight while moving over children, drops it on the last leave', () => {
		const changes: boolean[] = [];
		const t = new DragTracker((on) => changes.push(on));
		expect(t.enter(files)).toBe(true); // the zone
		t.enter(files); // a child
		t.leave(files); // left the child
		expect(t.active).toBe(true);
		t.leave(files); // left the zone
		expect(t.active).toBe(false);
		expect(changes).toEqual([true, false]);
		expect(t.enter(text)).toBe(false);
		expect(t.active).toBe(false);
		t.enter(files);
		t.reset();
		expect(t.active).toBe(false);
	});

	it('takes every dropped file, or only the first when multiple is off', () => {
		const a = png('a.png');
		const b = png('b.png');
		const dt = { items: [] as unknown as DataTransferItemList, files: [a, b] as unknown as FileList };
		expect(droppedFiles(dt)).toEqual([a, b]);
		expect(droppedFiles(dt, false)).toEqual([a]);
	});
});

describe('attachments in mock mode', () => {
	it('upload through the mock transport, list, refuse, delete', async () => {
		const server = new MockServer();
		const store = installAttachmentMock(server);
		const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
		try {
			const a = await uploadAttachment('I_12', png());
			expect(a.name).toBe('shot.png');
			const { attachments } = await api('GET /items/:iid/attachments', { params: { iid: 'I_12' } });
			expect(attachments.map((x) => x.id)).toEqual([a.id]);
			await expect(uploadAttachment('I_12', new File(['<html>'], 'a.txt', { type: 'text/plain' }))).rejects.toMatchObject({ code: 'unsupported_type' });
			store.readOnly.add('I_12');
			await expect(uploadAttachment('I_12', png())).rejects.toMatchObject({ code: 'forbidden' });
			await expect(api('DELETE /items/:iid/attachments/:id', { params: { iid: 'I_12', id: a.id } })).rejects.toMatchObject({ status: 403 });
			store.readOnly.clear();
			await api('DELETE /items/:iid/attachments/:id', { params: { iid: 'I_12', id: a.id } });
			expect((await api('GET /items/:iid/attachments', { params: { iid: 'I_12' } })).attachments).toEqual([]);
			await expect(api('DELETE /items/:iid/attachments/:id', { params: { iid: 'I_12', id: a.id } })).rejects.toMatchObject({ status: 404 });
		} finally {
			setUploadTransport(xhrTransport);
		}
	});
});
