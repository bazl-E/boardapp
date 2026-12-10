import {
	ATTACHMENT_FILE_RE,
	ATTACHMENTS_BRANCH,
	DEFAULT_BRANCH_WARNING,
	MAX_ATTACHMENT_BYTES,
	REPO_EMPTY_MESSAGE,
	attachmentPath,
	blockedReason,
	dispositionFor,
	displayName,
	limitForName,
	safeFileName,
	sniffBlocked,
	toAttachment,
	typeForName,
	type UploadedAttachment
} from '@boardapp/shared/attachments';
import { parseCover } from '@boardapp/shared/cover';
import type { Context } from 'hono';
import { gh } from '../ctx';
import type { AppEnv, Session } from '../env';
import { forbidden, HttpError, invalid, notFound } from '../errors';
import { errorFromResponse, GitHubError, RawJson, type GitHub } from '../github';
import { DOCS } from '../gql-docs';
import { implement } from '../routes';

/**
 * Attachments live in the item's repo on the orphan branch `boardapp-attachments` (never the default
 * branch), at `items/<issue-number>/<uuid>-<safe-name>`. GitHub has no upload API for issue attachments.
 *
 * An empty repository (no commits) is refused with 409 `repo_empty`: GitHub would make the first branch pushed to
 * it, ours, the default branch. If that already happened, uploads still work and carry a `warning`.
 *
 * Subrequests: upload 2 (resolve + contents PUT), first upload 7 (resolve, failed PUT, repo, blob, tree, commit, ref),
 * list 2, delete 3, download 1. CPU: the file is buffered and base64-encoded natively (Uint8Array.toBase64
 * or node:buffer, about 0.5 ms per MB), never in a JS loop over bytes, and the JSON body is concatenated rather
 * than stringified. Limits: 10 MB for images and other files, 25 MB for video (shared/src/attachments.ts).
 */

const WRITE_PERMISSIONS = new Set(['ADMIN', 'MAINTAIN', 'WRITE']);

interface IssueRef {
	owner: string;
	repo: string;
	number: number;
	writable: boolean;
	/** True when GitHub reports the repository has no commits. */
	empty: boolean;
	/** Default branch name, null when unknown or missing (empty repo). */
	defaultBranch: string | null;
	/** Issue body (for the card cover marker). */
	body: string;
}

async function resolveIssue(g: GitHub, iid: string): Promise<IssueRef> {
	const d = await g.graphql<{ node: { number?: number; body?: string; repository?: { name: string; viewerPermission: string | null; isEmpty?: boolean; defaultBranchRef?: { name: string } | null; owner: { login: string } } } | null }>(
		DOCS.AttachmentIssue,
		{ id: iid }
	);
	const n = d.node;
	if (!n?.number || !n.repository) throw notFound('Item not found');
	return {
		owner: n.repository.owner.login,
		repo: n.repository.name,
		number: n.number,
		writable: WRITE_PERMISSIONS.has(n.repository.viewerPermission ?? ''),
		empty: n.repository.isEmpty === true,
		defaultBranch: n.repository.defaultBranchRef?.name ?? null,
		body: n.body ?? ''
	};
}

function requireWriter(ref: IssueRef): void {
	if (!ref.writable) throw forbidden('You need write access to the repository to change attachments');
}

const tooLarge = (max = MAX_ATTACHMENT_BYTES) => new HttpError(413, 'too_large', `This file is too large (limit ${max / 1024 / 1024} MB${max < MAX_ATTACHMENT_BYTES ? '; videos up to 25 MB' : ''})`);

/** Reads a stream into one buffer, refusing more than `max` bytes as soon as it is exceeded. */
export async function readLimited(stream: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
	if (!stream) return new Uint8Array(0);
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => undefined);
			throw tooLarge();
		}
		chunks.push(value);
	}
	if (chunks.length === 1) return chunks[0]!;
	const out = new Uint8Array(total);
	let off = 0;
	for (const ch of chunks) {
		out.set(ch, off);
		off += ch.byteLength;
	}
	return out;
}

/** Base64 with a native encoder (no per-byte JS loop); chunked btoa as the last resort. */
export function toBase64(bytes: Uint8Array): string {
	const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
	if (typeof native === 'function') return native.call(bytes);
	const B = (globalThis as { Buffer?: { from(b: ArrayBufferLike, o: number, l: number): { toString(enc: string): string } } }).Buffer;
	if (B) return B.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
	let s = '';
	const CH = 0x8000;
	for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
	return btoa(s);
}

interface Upload {
	name: string;
	claimedType: string | null;
	bytes: Uint8Array;
}

async function readUpload(c: Context<AppEnv>, queryName: string | undefined): Promise<Upload> {
	const len = Number(c.req.header('content-length'));
	if (Number.isFinite(len) && len > MAX_ATTACHMENT_BYTES + 64 * 1024) throw tooLarge();
	const ct = c.req.header('content-type') ?? '';
	if (/^multipart\/form-data/i.test(ct)) {
		const form = await c.req.raw.formData();
		const f = form.get('file');
		if (!f || typeof f === 'string') throw invalid('Multipart upload needs a `file` field');
		if (f.size > MAX_ATTACHMENT_BYTES) throw tooLarge();
		return { name: queryName || f.name, claimedType: f.type || null, bytes: new Uint8Array(await f.arrayBuffer()) };
	}
	if (!queryName) throw invalid('Raw uploads need ?name=');
	const bytes = await readLimited(c.req.raw.body, MAX_ATTACHMENT_BYTES);
	return { name: queryName, claimedType: ct || null, bytes };
}

function contentsPath(ref: { owner: string; repo: string }, path: string): string {
	return `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/contents/${path}`;
}
function repoPath(ref: { owner: string; repo: string }): string {
	return `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
}

const isMissingBranch = (e: unknown) => e instanceof GitHubError && (e.status === 404 || e.status === 422) && /branch|ref|not found/i.test(e.message);

const repoEmpty = () => new HttpError(409, 'repo_empty', REPO_EMPTY_MESSAGE);

/**
 * Fresh check right before creating the branch: `GET /repos/{o}/{r}`. Empty when GitHub reports no default branch,
 * or when `size` is 0 and the default branch ref does not exist (404, or 409 "Git Repository is empty").
 * `size` alone is not trusted: GitHub computes it lazily and a tiny new repo can report 0.
 */
async function assertNotEmpty(g: GitHub, ref: IssueRef): Promise<string | null> {
	const base = repoPath(ref);
	const repo = await g.rest<{ size?: number; default_branch?: string | null }>('GET', base);
	const def = repo.default_branch || null;
	if (!def) throw repoEmpty();
	if (repo.size === 0 && def !== ATTACHMENTS_BRANCH) {
		try {
			await g.rest('GET', `${base}/git/ref/heads/${encodeURIComponent(def)}`);
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 404 || e.status === 409)) throw repoEmpty();
			throw e;
		}
	}
	return def;
}

const README = `# boardapp attachments\n\nFiles attached to issues in boardapp, one folder per issue (\`items/<issue-number>/\`).\nThis branch has no shared history with the default branch; do not merge it.\n`;

/** Creates the orphan branch with its first file: blob, tree (no base), commit (no parents), ref. */
async function createBranchWith(g: GitHub, ref: IssueRef, path: string, b64: string, message: string): Promise<void> {
	const base = repoPath(ref);
	const blob = await g.rest<{ sha: string }>('POST', `${base}/git/blobs`, new RawJson(`{"encoding":"base64","content":"${b64}"}`));
	const tree = await g.rest<{ sha: string }>('POST', `${base}/git/trees`, {
		tree: [
			{ path: 'README.md', mode: '100644', type: 'blob', content: README },
			{ path, mode: '100644', type: 'blob', sha: blob.sha }
		]
	});
	const commit = await g.rest<{ sha: string }>('POST', `${base}/git/commits`, { message, tree: tree.sha, parents: [] });
	await g.rest('POST', `${base}/git/refs`, { ref: `refs/heads/${ATTACHMENTS_BRANCH}`, sha: commit.sha });
}

implement('POST /items/:iid/attachments', async (c, { params, query, session }) => {
	const g = gh(session);
	const up = await readUpload(c, query.name);
	const name = safeFileName(up.name);
	const why = blockedReason(up.name, up.claimedType) ?? blockedReason(name) ?? sniffBlocked(up.bytes.subarray(0, 1024));
	if (why) throw new HttpError(415, 'unsupported_type', why);
	if (up.bytes.byteLength === 0) throw invalid('The file is empty');
	const max = limitForName(name);
	if (up.bytes.byteLength > max) throw tooLarge(max);
	const ref = await resolveIssue(g, params.iid);
	requireWriter(ref);
	// Never write into an empty repository: the contents PUT or our orphan branch would become its default branch.
	if (ref.empty) throw repoEmpty();
	let defaultBranch = ref.defaultBranch;

	const file = `${crypto.randomUUID()}-${name}`;
	const path = attachmentPath(ref.number, file);
	const b64 = toBase64(up.bytes);
	const message = `Attach ${name} to #${ref.number} (by @${session.user.login} via boardapp)`;
	// Base64 needs no JSON escaping: concatenate instead of JSON.stringify over the whole payload (CPU).
	const putBody = new RawJson(`{"message":${JSON.stringify(message)},"branch":"${ATTACHMENTS_BRANCH}","content":"${b64}"}`);
	const put = () => g.rest('PUT', contentsPath(ref, path), putBody);
	try {
		await put();
	} catch (e) {
		if (!isMissingBranch(e)) throw e;
		defaultBranch = await assertNotEmpty(g, ref);
		try {
			await createBranchWith(g, ref, path, b64, message);
		} catch (e2) {
			// Another upload created the branch first: write into it.
			if (e2 instanceof GitHubError && e2.status === 422) await put();
			else throw e2;
		}
	}
	const out: UploadedAttachment = toAttachment(ref.owner, ref.repo, ref.number, file, up.bytes.byteLength);
	if (defaultBranch === ATTACHMENTS_BRANCH) out.warning = DEFAULT_BRANCH_WARNING;
	return out;
});

implement('GET /items/:iid/attachments', async (_c, { params, session }) => {
	const g = gh(session);
	const ref = await resolveIssue(g, params.iid);
	// The cover marker comes with the issue lookup above: no extra subrequest.
	const cover = parseCover(ref.body);
	let list: { type: string; name: string; size: number }[];
	try {
		list = await g.rest<{ type: string; name: string; size: number }[]>('GET', `${contentsPath(ref, `items/${ref.number}`)}?ref=${ATTACHMENTS_BRANCH}`);
	} catch (e) {
		if (e instanceof GitHubError && e.status === 404) return { attachments: [], cover };
		throw e;
	}
	const files = Array.isArray(list) ? list.filter((f) => f.type === 'file' && ATTACHMENT_FILE_RE.test(f.name)) : [];
	return { attachments: files.map((f) => toAttachment(ref.owner, ref.repo, ref.number, f.name, f.size)), cover };
});

implement('DELETE /items/:iid/attachments/:id', async (_c, { params, session }) => {
	const g = gh(session);
	const ref = await resolveIssue(g, params.iid);
	requireWriter(ref);
	const path = attachmentPath(ref.number, params.id);
	let meta: { sha: string };
	try {
		meta = await g.rest<{ sha: string }>('GET', `${contentsPath(ref, path)}?ref=${ATTACHMENTS_BRANCH}`);
	} catch (e) {
		if (e instanceof GitHubError && e.status === 404) throw notFound('Attachment not found');
		throw e;
	}
	await g.rest('DELETE', contentsPath(ref, path), {
		message: `Remove ${displayName(params.id)} from #${ref.number} (by @${session.user.login} via boardapp)`,
		sha: meta.sha,
		branch: ATTACHMENTS_BRANCH
	});
	return null;
});

/** RFC 6266 / 5987 Content-Disposition with an ASCII fallback. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
	const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

implement('GET /attachments/:owner/:repo/:n/:file', async (c, { params, session }) => {
	return streamAttachment(c, session, params.owner, params.repo, params.n, params.file);
});

async function streamAttachment(c: Context<AppEnv>, session: Session, owner: string, repo: string, n: number, file: string): Promise<Response> {
	const headers: Record<string, string> = { accept: 'application/vnd.github.raw+json' };
	const range = c.req.header('range');
	if (range && /^bytes=\d*-\d*$/.test(range)) headers.range = range;
	const res = await gh(session).raw('GET', `${contentsPath({ owner, repo }, attachmentPath(n, file))}?ref=${ATTACHMENTS_BRANCH}`, undefined, { headers });
	if (!res.ok) {
		if (res.status === 416) return new Response(null, { status: 416, headers: { 'content-range': res.headers.get('content-range') ?? '' } });
		throw await errorFromResponse(res);
	}
	const type = typeForName(file);
	// `?download=1` asks for a real download (the media viewer's Download button); every other header stays the same.
	const download = c.req.query('download') === '1';
	const out = new Headers({
		'content-type': type,
		'content-disposition': contentDisposition(download ? 'attachment' : dispositionFor(type), displayName(file)),
		'x-content-type-options': 'nosniff',
		'cache-control': 'private, max-age=300',
		'accept-ranges': 'bytes'
	});
	for (const h of ['content-length', 'content-range', 'etag', 'last-modified']) {
		const v = res.headers.get(h);
		if (v) out.set(h, v);
	}
	return new Response(res.body, { status: res.status === 206 ? 206 : 200, headers: out });
}
