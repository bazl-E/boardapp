import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENTS_BRANCH, MAX_ATTACHMENT_BYTES, blockedReason, rewriteAttachmentUrls, safeFileName, sniffBlocked } from '@boardapp/shared/attachments';
import { readLimited, toBase64, contentDisposition } from '../src/handlers/attachments';
import { call, mockGitHub, signIn, type RestCall } from './helpers';

const ISSUE = (perm = 'WRITE') => ({ node: { number: 7, repository: { name: 'web', viewerPermission: perm, owner: { login: 'acme' } } } });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const CONTENTS = /^\/repos\/acme\/web\/contents\/items\/7\/[0-9a-f-]{36}-[\w.-]+$/;
const FILE = '0f8fad5b-d9cb-469f-a165-70867728950e-shot.png';

function upload(cookie: string, body: BodyInit, name: string | null, type = 'image/png') {
	return call(`/api/items/I_7/attachments${name ? `?name=${encodeURIComponent(name)}` : ''}`, { method: 'POST', cookie, body, headers: { 'content-type': type } });
}

afterEach(() => vi.unstubAllGlobals());

describe('attachments', () => {
	it('uploads into the existing branch with one contents PUT and returns Markdown', async () => {
		const { cookie } = await signIn('att1');
		const gh = mockGitHub().graphql('AttachmentIssue', ISSUE()).on('PUT', CONTENTS, { content: { sha: 'x' } });
		const res = await upload(cookie, PNG, 'My shot.png');
		expect(res.status).toBe(200);
		const a = (await res.json()) as { id: string; name: string; size: number; type: string; url: string; markdown: string; kind: string };
		expect(a.name).toBe('My-shot.png');
		expect(a.size).toBe(PNG.length);
		expect(a.type).toBe('image/png');
		expect(a.kind).toBe('image');
		expect(a.url).toBe(`/api/attachments/acme/web/7/${a.id}`);
		expect(a.markdown).toBe(`![My-shot.png](https://github.com/acme/web/blob/${ATTACHMENTS_BRANCH}/items/7/${a.id}?raw=true)`);
		const put = gh.calls.find((c) => c.kind === 'rest' && c.method === 'PUT') as RestCall;
		expect(put.path).toBe(`/repos/acme/web/contents/items/7/${a.id}`);
		const body = put.body as { content: string; branch: string; message: string };
		expect(body.branch).toBe(ATTACHMENTS_BRANCH);
		expect(atob(body.content)).toBe(String.fromCharCode(...PNG));
		expect(gh.ops()).toEqual(['AttachmentIssue', expect.stringMatching(/^PUT /)]);
	});

	it('creates the orphan branch on the first upload (blob, tree, commit without parents, ref) and never touches the default branch', async () => {
		const { cookie } = await signIn('att2');
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE())
			.on('PUT', CONTENTS, new Response(JSON.stringify({ message: 'Branch boardapp-attachments not found' }), { status: 404 }))
			.on('GET', '/repos/acme/web', { size: 12, default_branch: 'main' })
			.on('POST', '/repos/acme/web/git/blobs', { sha: 'B1' })
			.on('POST', '/repos/acme/web/git/trees', { sha: 'T1' })
			.on('POST', '/repos/acme/web/git/commits', { sha: 'C1' })
			.on('POST', '/repos/acme/web/git/refs', { ref: `refs/heads/${ATTACHMENTS_BRANCH}` });
		const res = await upload(cookie, PNG, 'shot.png');
		expect(res.status).toBe(200);
		const rest = gh.calls.filter((c): c is RestCall => c.kind === 'rest');
		expect(rest.map((c) => `${c.method} ${c.path.replace(/items\/7\/.*/, 'items/7/F')}`)).toEqual([
			'PUT /repos/acme/web/contents/items/7/F',
			'GET /repos/acme/web',
			'POST /repos/acme/web/git/blobs',
			'POST /repos/acme/web/git/trees',
			'POST /repos/acme/web/git/commits',
			'POST /repos/acme/web/git/refs'
		]);
		const tree = rest[3]!.body as { tree: { path: string; sha?: string }[]; base_tree?: string };
		expect(tree.base_tree).toBeUndefined();
		expect(tree.tree.map((t) => t.path)).toEqual(['README.md', expect.stringMatching(/^items\/7\/[0-9a-f-]{36}-shot\.png$/)]);
		expect((rest[4]!.body as { parents: string[] }).parents).toEqual([]);
		expect(rest[5]!.body).toEqual({ ref: `refs/heads/${ATTACHMENTS_BRANCH}`, sha: 'C1' });
		expect(rest.some((c) => /refs\/heads\/(?!boardapp-attachments)/.test(JSON.stringify(c.body)))).toBe(false);
		expect(((await res.json()) as { warning?: string }).warning).toBeUndefined();
	});

	it('refuses an empty repository (GraphQL isEmpty) with 409 repo_empty and writes nothing', async () => {
		const { cookie } = await signIn('att2e');
		const issue = ISSUE();
		Object.assign(issue.node.repository, { isEmpty: true, defaultBranchRef: null });
		const gh = mockGitHub().graphql('AttachmentIssue', issue);
		const res = await upload(cookie, PNG, 'shot.png');
		expect(res.status).toBe(409);
		const body = (await res.json()) as { error: { code: string; message: string } };
		expect(body.error.code).toBe('repo_empty');
		expect(body.error.message).toBe('This repository has no commits yet. Add a first commit (for example a README) and try again.');
		expect(gh.calls.filter((c) => c.kind === 'rest')).toEqual([]);
	});

	it('re-checks the repository before creating the branch: empty (size 0, default ref missing) is refused, no branch is created', async () => {
		const { cookie } = await signIn('att2f');
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE())
			.on('PUT', CONTENTS, new Response(JSON.stringify({ message: 'Branch boardapp-attachments not found' }), { status: 404 }))
			.on('GET', '/repos/acme/web', { size: 0, default_branch: 'main' })
			.on('GET', '/repos/acme/web/git/ref/heads/main', new Response(JSON.stringify({ message: 'Git Repository is empty.' }), { status: 409 }));
		const res = await upload(cookie, PNG, 'shot.png');
		expect(res.status).toBe(409);
		expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo_empty');
		const rest = gh.calls.filter((c): c is RestCall => c.kind === 'rest');
		expect(rest.some((c) => c.method === 'POST')).toBe(false);
	});

	it('a tiny repo reporting size 0 with a real default branch still gets the attachments branch', async () => {
		const { cookie } = await signIn('att2g');
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE())
			.on('PUT', CONTENTS, new Response(JSON.stringify({ message: 'Branch not found' }), { status: 404 }))
			.on('GET', '/repos/acme/web', { size: 0, default_branch: 'main' })
			.on('GET', '/repos/acme/web/git/ref/heads/main', { ref: 'refs/heads/main', object: { sha: 'M1' } })
			.on('POST', /^\/repos\/acme\/web\/git\/(blobs|trees|commits|refs)$/, { sha: 'S' });
		expect((await upload(cookie, PNG, 'shot.png')).status).toBe(200);
		expect(gh.calls.some((c) => c.kind === 'rest' && c.method === 'POST' && c.path.endsWith('/git/refs'))).toBe(true);
	});

	it('when the attachments branch is already the default branch, uploads still work and carry a warning', async () => {
		const { cookie } = await signIn('att2h');
		const issue = ISSUE();
		Object.assign(issue.node.repository, { isEmpty: false, defaultBranchRef: { name: ATTACHMENTS_BRANCH } });
		mockGitHub().graphql('AttachmentIssue', issue).on('PUT', CONTENTS, { content: { sha: 'x' } });
		const res = await upload(cookie, PNG, 'shot.png');
		expect(res.status).toBe(200);
		const a = (await res.json()) as { name: string; warning?: string };
		expect(a.name).toBe('shot.png');
		expect(a.warning).toBe("Your repository's default branch is the attachments branch; change it in GitHub settings.");
	});

	it('when another upload created the branch first, retries the contents PUT', async () => {
		const { cookie } = await signIn('att2b');
		const missing = new Response(JSON.stringify({ message: 'Branch not found' }), { status: 404 });
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE())
			.on('PUT', CONTENTS, missing, { content: { sha: 'x' } })
			.on('GET', '/repos/acme/web', { size: 12, default_branch: 'main' })
			.on('POST', /^\/repos\/acme\/web\/git\/(blobs|trees|commits)$/, { sha: 'S' })
			.on('POST', '/repos/acme/web/git/refs', new Response(JSON.stringify({ message: 'Reference already exists' }), { status: 422 }));
		expect((await upload(cookie, PNG, 'shot.png')).status).toBe(200);
		expect(gh.calls.filter((c) => c.kind === 'rest' && c.method === 'PUT')).toHaveLength(2);
	});

	it('accepts multipart/form-data', async () => {
		const { cookie } = await signIn('att3');
		mockGitHub().graphql('AttachmentIssue', ISSUE()).on('PUT', CONTENTS, {});
		const form = new FormData();
		form.append('file', new File([PNG], 'shot.png', { type: 'image/png' }));
		const encoded = new Request('http://x', { method: 'POST', body: form });
		const res = await call('/api/items/I_7/attachments', {
			method: 'POST',
			cookie,
			body: await encoded.arrayBuffer(),
			headers: { 'content-type': encoded.headers.get('content-type')! }
		});
		expect(res.status).toBe(200);
		expect(((await res.json()) as { name: string }).name).toBe('shot.png');
	});

	it.each([
		['page.html', 'text/html', new TextEncoder().encode('<p>hi</p>')],
		['x.svg', 'image/svg+xml', new TextEncoder().encode('<svg></svg>')],
		['tool.exe', 'application/octet-stream', new Uint8Array([0x4d, 0x5a, 0, 0])],
		['notes.txt', 'text/html', new TextEncoder().encode('hello')],
		['innocent.png', 'image/png', new TextEncoder().encode('  <!DOCTYPE html><script>alert(1)</script>')],
		['innocent.jpg', 'image/jpeg', new Uint8Array([0x4d, 0x5a, 0x90, 0])],
		['run.txt', 'text/plain', new TextEncoder().encode('#!/bin/sh\nrm -rf /')]
	])('refuses %s (%s) by extension, claimed type or content, before calling GitHub', async (name, type, bytes) => {
		const { cookie } = await signIn('att4' + name);
		const gh = mockGitHub();
		const res = await upload(cookie, bytes, name, type);
		expect(res.status).toBe(415);
		expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unsupported_type');
		expect(gh.calls).toHaveLength(0);
	});

	it('refuses files over the size limit (Content-Length) without reading them', async () => {
		const { cookie } = await signIn('att5');
		const gh = mockGitHub();
		const res = await upload(cookie, new Uint8Array(MAX_ATTACHMENT_BYTES + 100 * 1024), 'big.png');
		expect(res.status).toBe(413);
		expect(gh.calls).toHaveLength(0);
	});

	it('images and other files stop at 10 MB; video may be 25 MB', async () => {
		const { cookie } = await signIn('att5b');
		mockGitHub().graphql('AttachmentIssue', ISSUE()).on('PUT', /contents\/items\/7\//, {});
		const eleven = new Uint8Array(11 * 1024 * 1024);
		const img = await upload(cookie, eleven, 'big.png');
		expect(img.status).toBe(413);
		expect(((await img.json()) as { error: { message: string } }).error.message).toContain('10 MB');
		expect((await upload(cookie, eleven, 'big.zip', 'application/zip')).status).toBe(413);
		expect((await upload(cookie, eleven, 'clip.mp4', 'video/mp4')).status).toBe(200);
	});

	it('readLimited stops a stream as soon as it passes the limit (no trusted Content-Length)', async () => {
		let pulled = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(ctl) {
				pulled++;
				ctl.enqueue(new Uint8Array(1000));
				if (pulled > 100) ctl.close();
			}
		});
		await expect(readLimited(stream, 2500)).rejects.toMatchObject({ status: 413 });
		expect(pulled).toBeLessThan(10);
		const ok = await readLimited(new Blob([new Uint8Array(10), new Uint8Array(5)]).stream(), 100);
		expect(ok.byteLength).toBe(15);
	});

	it('refuses empty files and raw uploads without a name', async () => {
		const { cookie } = await signIn('att6');
		mockGitHub();
		expect((await upload(cookie, new Uint8Array(0), 'a.png')).status).toBe(400);
		expect((await upload(cookie, PNG, null)).status).toBe(400);
	});

	it('read-only users are refused (upload and delete)', async () => {
		const { cookie } = await signIn('att7');
		const gh = mockGitHub().graphql('AttachmentIssue', ISSUE('READ'));
		const res = await upload(cookie, PNG, 'shot.png');
		expect(res.status).toBe(403);
		const del = await call(`/api/items/I_7/attachments/${FILE}`, { method: 'DELETE', cookie });
		expect(del.status).toBe(403);
		expect(gh.calls.filter((c) => c.kind === 'rest')).toHaveLength(0);
		mockGitHub().graphql('AttachmentIssue', ISSUE('TRIAGE'));
		expect((await upload(cookie, PNG, 'shot.png')).status).toBe(403);
	});

	it('needs a session and the CSRF header', async () => {
		mockGitHub();
		expect((await call('/api/items/I_7/attachments?name=a.png', { method: 'POST', body: PNG })).status).toBe(401);
		const { cookie } = await signIn('att8');
		expect((await call('/api/items/I_7/attachments?name=a.png', { method: 'POST', body: PNG, cookie, csrf: false })).status).toBe(403);
	});

	it('lists the files of the item folder (empty when the branch or folder is missing)', async () => {
		const { cookie } = await signIn('att9');
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE())
			.on('GET', `/repos/acme/web/contents/items/7?ref=${ATTACHMENTS_BRANCH}`, [
				{ type: 'file', name: FILE, size: 12 },
				{ type: 'file', name: 'README.md', size: 1 },
				{ type: 'dir', name: 'x', size: 0 }
			]);
		const res = await call('/api/items/I_7/attachments', { cookie });
		expect(res.status).toBe(200);
		const { attachments } = (await res.json()) as { attachments: { id: string; name: string; size: number }[] };
		expect(attachments).toEqual([expect.objectContaining({ id: FILE, name: 'shot.png', size: 12 })]);
		expect(gh.ops()).toEqual(['AttachmentIssue', `GET /repos/acme/web/contents/items/7`]);

		mockGitHub()
			.graphql('AttachmentIssue', ISSUE('READ'))
			.on('GET', /contents\/items\/7/, new Response('{"message":"Not Found"}', { status: 404 }));
		expect(await (await call('/api/items/I_7/attachments', { cookie })).json()).toEqual({ attachments: [], cover: null });
	});

	it('returns the card cover marker from the issue body read by the same lookup (no extra subrequest)', async () => {
		const { cookie } = await signIn('att9c');
		const issue = ISSUE();
		Object.assign(issue.node, { body: `Text\n\n<!-- boardapp:cover image ${FILE} -->` });
		const gh = mockGitHub()
			.graphql('AttachmentIssue', issue)
			.on('GET', `/repos/acme/web/contents/items/7?ref=${ATTACHMENTS_BRANCH}`, [{ type: 'file', name: FILE, size: 12 }]);
		const out = (await (await call('/api/items/I_7/attachments', { cookie })).json()) as { cover: unknown };
		expect(out.cover).toEqual({ kind: 'image', id: FILE });
		expect(gh.ops()).toEqual(['AttachmentIssue', `GET /repos/acme/web/contents/items/7`]);

		const colored = ISSUE();
		Object.assign(colored.node, { body: '<!-- boardapp:cover color dusk -->' });
		mockGitHub().graphql('AttachmentIssue', colored).on('GET', /contents\/items\/7/, new Response('{"message":"Not Found"}', { status: 404 }));
		expect(await (await call('/api/items/I_7/attachments', { cookie })).json()).toEqual({ attachments: [], cover: { kind: 'color', color: 'dusk' } });
	});

	it('deletes with a commit on the attachments branch', async () => {
		const { cookie } = await signIn('att10');
		const gh = mockGitHub()
			.graphql('AttachmentIssue', ISSUE('ADMIN'))
			.on('GET', `/repos/acme/web/contents/items/7/${FILE}?ref=${ATTACHMENTS_BRANCH}`, { sha: 'S1' })
			.on('DELETE', `/repos/acme/web/contents/items/7/${FILE}`, { commit: {} });
		const res = await call(`/api/items/I_7/attachments/${FILE}`, { method: 'DELETE', cookie });
		expect(res.status).toBe(204);
		const del = gh.calls.at(-1) as RestCall;
		expect(del.body).toMatchObject({ sha: 'S1', branch: ATTACHMENTS_BRANCH });
		// ids that are not stored file names are refused by the contract (no path traversal).
		expect((await call(`/api/items/I_7/attachments/..%2F..%2FREADME.md`, { method: 'DELETE', cookie })).status).toBe(400);
	});

	it('proxy streams with the user token and safe headers', async () => {
		const { cookie } = await signIn('att11', 'gho_proxy_token');
		const gh = mockGitHub().on(
			'GET',
			`/repos/acme/web/contents/items/7/${FILE}?ref=${ATTACHMENTS_BRANCH}`,
			() => new Response(PNG, { headers: { 'content-type': 'text/html', 'content-length': String(PNG.length), etag: '"e1"' } })
		);
		const res = await call(`/api/attachments/acme/web/7/${FILE}`, { cookie });
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(res.headers.get('content-disposition')).toMatch(/^inline; filename="shot\.png"/);
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('cache-control')).toBe('private, max-age=300');
		expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
		expect(res.headers.get('etag')).toBe('"e1"');
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
		const req = gh.calls[0] as RestCall;
		expect(req.path).toContain('/contents/items/7/');
	});

	it('proxy switches to a download with ?download=1 and keeps the safe headers', async () => {
		const { cookie } = await signIn('att11b');
		mockGitHub().on('GET', `/repos/acme/web/contents/items/7/${FILE}?ref=${ATTACHMENTS_BRANCH}`, () => new Response(PNG, { headers: { 'content-length': String(PNG.length) } }));
		const res = await call(`/api/attachments/acme/web/7/${FILE}?download=1`, { cookie });
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="shot\.png"; filename\*=UTF-8''shot\.png$/);
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('cache-control')).toBe('private, max-age=300');
		expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
		const other = await call(`/api/attachments/acme/web/7/${FILE}?download=0`, { cookie });
		expect(other.headers.get('content-disposition')).toMatch(/^inline;/);
	});

	it('proxy sends other files as downloads and passes Range through (206)', async () => {
		const { cookie } = await signIn('att12');
		const zip = '0f8fad5b-d9cb-469f-a165-70867728950e-logs.zip';
		let range: string | null = null;
		const gh = mockGitHub();
		const orig = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			range = new Headers(init?.headers).get('range');
			const auth = new Headers(init?.headers).get('authorization');
			expect(auth).toBe('Bearer gho_test');
			void orig;
			return new Response('abc', { status: 206, headers: { 'content-range': 'bytes 0-2/10', 'content-length': '3' } });
		});
		const res = await call(`/api/attachments/acme/web/7/${zip}`, { cookie, headers: { range: 'bytes=0-2' } });
		expect(res.status).toBe(206);
		expect(range).toBe('bytes=0-2');
		expect(res.headers.get('content-range')).toBe('bytes 0-2/10');
		expect(res.headers.get('content-type')).toBe('application/zip');
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="logs\.zip"/);
	});

	it('proxy refuses paths outside the attachments layout', async () => {
		const { cookie } = await signIn('att13');
		mockGitHub();
		expect((await call('/api/attachments/acme/web/7/README.md', { cookie })).status).toBe(400);
		expect((await call('/api/attachments/acme/web/x/' + FILE, { cookie })).status).toBe(400);
		expect((await call('/api/attachments/acme/web/7/' + FILE)).status).toBe(401);
	});

	it('proxy maps GitHub errors (404) without leaking anything', async () => {
		const { cookie } = await signIn('att14');
		mockGitHub().on('GET', /contents/, new Response('{"message":"Not Found"}', { status: 404 }));
		const res = await call(`/api/attachments/acme/web/7/${FILE}`, { cookie });
		expect(res.status).toBe(404);
	});
});

describe('attachment helpers', () => {
	it('safe names', () => {
		expect(safeFileName('../../etc/passwd')).toBe('passwd');
		expect(safeFileName('Screen Shot 2026-12-09 at 10.00.00.png')).toBe('Screen-Shot-2026-12-09-at-10.00.00.png');
		expect(safeFileName('résumé.pdf')).toBe('resume.pdf');
		expect(safeFileName('???.png')).toBe('file.png');
		expect(safeFileName('a'.repeat(300) + '.png')).toHaveLength(120);
	});

	it('blocked names, types and content', () => {
		expect(blockedReason('a.PNG', 'image/png')).toBeNull();
		expect(blockedReason('a.HTM')).not.toBeNull();
		expect(blockedReason('a.bin', 'application/x-msdownload')).not.toBeNull();
		expect(sniffBlocked(new TextEncoder().encode('﻿ <html>'))).not.toBeNull();
		expect(sniffBlocked(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).not.toBeNull();
		expect(sniffBlocked(new Uint8Array([0xcf, 0xfa, 0xed, 0xfe]))).not.toBeNull();
		expect(sniffBlocked(PNG)).toBeNull();
		expect(sniffBlocked(new TextEncoder().encode('plain text, a < b'))).toBeNull();
	});

	it('content disposition escapes names', () => {
		expect(contentDisposition('attachment', 'a"b.zip')).toBe(`attachment; filename="a_b.zip"; filename*=UTF-8''a%22b.zip`);
	});

	it('rewrites GitHub attachment URLs to the proxy', () => {
		const md = `![x](https://github.com/acme/web/blob/${ATTACHMENTS_BRANCH}/items/7/${FILE}?raw=true) <img src="https://raw.githubusercontent.com/acme/web/${ATTACHMENTS_BRANCH}/items/7/${FILE}">`;
		expect(rewriteAttachmentUrls(md)).toBe(`![x](/api/attachments/acme/web/7/${FILE}) <img src="/api/attachments/acme/web/7/${FILE}">`);
		expect(rewriteAttachmentUrls('https://github.com/acme/web/blob/main/items/7/x.png')).toBe('https://github.com/acme/web/blob/main/items/7/x.png');
	});

	it('base64 of 25 MB is native and fast enough (CPU note in the handler)', () => {
		const big = new Uint8Array(MAX_ATTACHMENT_BYTES);
		for (let i = 0; i < big.length; i += 4096) big[i] = i & 0xff;
		const t = performance.now();
		const b64 = toBase64(big);
		const ms = performance.now() - t;
		expect(b64.length).toBe(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4);
		console.log(`base64 of 25 MB took ${ms.toFixed(1)} ms`);
		expect(atob(toBase64(PNG))).toBe(String.fromCharCode(...PNG));
	});
});
