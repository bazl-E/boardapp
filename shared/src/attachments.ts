import { z } from 'zod';

/**
 * Attachments: files stored in the item's repo on the orphan branch `boardapp-attachments`, at
 * `items/<issue-number>/<uuid>-<safe-file-name>`. Shared by the Worker (checks, paths) and the app
 * (client-side checks, URL rewriting, Markdown).
 */

export const ATTACHMENTS_BRANCH = 'boardapp-attachments';
/**
 * Limits per file (bytes). The Worker buffers the file and base64-encodes it for GitHub's API (about 0.5 ms
 * of CPU per MB with the native encoder), so images and other files stop at 10 MB and only video gets 25 MB.
 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = MAX_ATTACHMENT_BYTES;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const AttachmentKind = z.enum(['image', 'video', 'file']);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

export const Attachment = z.object({
	/** The stored file name `<uuid>-<safe-name>`; the `:id` of DELETE. */
	id: z.string(),
	/** Original (sanitised) file name, for display. */
	name: z.string(),
	size: z.number().int().nonnegative(),
	/** MIME type the Worker serves it with. */
	type: z.string(),
	kind: AttachmentKind,
	/** Proxy URL (relative to the app origin): streams the file with the viewer's own GitHub token. */
	url: z.string(),
	/** github.com URL (works for GitHub users with access to the repo). */
	githubUrl: z.string(),
	/** Markdown to insert in a description or comment (uses githubUrl, so it also works on GitHub). */
	markdown: z.string()
});
export type Attachment = z.infer<typeof Attachment>;

/** Upload response: the attachment, plus a warning for the person when the repository needs attention. */
export const UploadedAttachment = Attachment.extend({ warning: z.string().optional() });
export type UploadedAttachment = z.infer<typeof UploadedAttachment>;

/** Shown when GitHub made the attachments branch the repository's default (an empty repo got its first push from us). */
export const DEFAULT_BRANCH_WARNING = "Your repository's default branch is the attachments branch; change it in GitHub settings.";
/** 409 `repo_empty`: an empty repository would make the attachments branch its default. */
export const REPO_EMPTY_MESSAGE = 'This repository has no commits yet. Add a first commit (for example a README) and try again.';

/** A stored file name: uuid, dash, safe name. */
export const ATTACHMENT_FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[A-Za-z0-9._-]{1,120}$/;

const EXT_TYPES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	ico: 'image/x-icon',
	heic: 'image/heic',
	mp4: 'video/mp4',
	m4v: 'video/mp4',
	webm: 'video/webm',
	mov: 'video/quicktime',
	ogv: 'video/ogg',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	m4a: 'audio/mp4',
	pdf: 'application/pdf',
	txt: 'text/plain; charset=utf-8',
	log: 'text/plain; charset=utf-8',
	md: 'text/plain; charset=utf-8',
	csv: 'text/csv; charset=utf-8',
	json: 'application/json',
	zip: 'application/zip',
	gz: 'application/gzip',
	tar: 'application/x-tar',
	'7z': 'application/x-7z-compressed',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	fig: 'application/octet-stream',
	sketch: 'application/octet-stream'
};

/** Extensions refused outright: executables, scripts, installers and anything a browser may run as a page. */
export const BLOCKED_EXTENSIONS = new Set([
	'exe', 'dll', 'com', 'bat', 'cmd', 'msi', 'msp', 'scr', 'pif', 'cpl', 'hta', 'jar', 'vbs', 'vbe', 'wsf', 'wsh', 'ps1', 'psm1',
	'sh', 'bash', 'zsh', 'csh', 'ksh', 'command', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'ipa', 'appimage', 'run', 'bin', 'elf',
	'js', 'mjs', 'cjs', 'jsx', 'ts', 'php', 'phtml', 'cgi', 'pl', 'py', 'rb', 'asp', 'aspx', 'jsp',
	'html', 'htm', 'xhtml', 'shtml', 'xht', 'mht', 'mhtml', 'svg', 'svgz', 'xml', 'xsl', 'xslt', 'swf', 'reg', 'lnk', 'url', 'desktop'
]);

/** Claimed MIME types refused outright. */
const BLOCKED_TYPE_RE =
	/^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/(x-)?javascript|application\/ecmascript|application\/x-msdownload|application\/x-msdos-program|application\/x-ms-installer|application\/x-executable|application\/x-elf|application\/x-mach-binary|application\/x-sh|application\/x-csh|text\/x-shellscript|application\/java-archive|application\/vnd\.microsoft\.portable-executable|application\/x-httpd-php|application\/hta|application\/x-shockwave-flash)\b/i;

export function extensionOf(name: string): string {
	const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
	return m ? m[1]!.toLowerCase() : '';
}

/** The type the Worker serves a stored file with (from its extension only, never from the client). */
export function typeForName(name: string): string {
	return EXT_TYPES[extensionOf(name)] ?? 'application/octet-stream';
}

export function kindForType(type: string): AttachmentKind {
	if (type.startsWith('image/') && type !== 'image/heic') return 'image';
	if (type.startsWith('video/')) return 'video';
	return 'file';
}

/** Size limit for a file name (by its type). */
export function limitForName(name: string): number {
	return kindForType(typeForName(name)) === 'video' ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
}

/** Images and video open inline; everything else downloads. */
export function dispositionFor(type: string): 'inline' | 'attachment' {
	return kindForType(type) === 'file' ? 'attachment' : 'inline';
}

/** A file name safe for a repo path and a URL segment: ASCII letters, digits, dot, dash, underscore; at most 120 chars. */
export function safeFileName(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const ext = extensionOf(base);
	let stem = ext ? base.slice(0, -(ext.length + 1)) : base;
	stem = stem
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^\w.-]+/g, '-')
		.replace(/_+/g, '_')
		.replace(/-+/g, '-')
		.replace(/^[-.]+|[-.]+$/g, '');
	if (!stem) stem = 'file';
	const tail = ext ? '.' + ext : '';
	return stem.slice(0, 120 - tail.length) + tail;
}

/** Why a file name or claimed type is refused, or null. Content is checked separately (sniffBlocked). */
export function blockedReason(name: string, claimedType?: string | null): string | null {
	const ext = extensionOf(name);
	if (BLOCKED_EXTENSIONS.has(ext)) return `.${ext} files are not allowed`;
	if (claimedType && BLOCKED_TYPE_RE.test(claimedType.trim())) return `${claimedType.split(';')[0]} files are not allowed`;
	return null;
}

/** Content sniffing on the first bytes: executables, scripts and HTML/SVG/XML documents are refused whatever the name says. */
export function sniffBlocked(head: Uint8Array): string | null {
	const b = head;
	const at = (i: number) => b[i] ?? -1;
	if (at(0) === 0x4d && at(1) === 0x5a) return 'Windows executables are not allowed';
	if (at(0) === 0x7f && at(1) === 0x45 && at(2) === 0x4c && at(3) === 0x46) return 'ELF executables are not allowed';
	const magic = ((at(0) << 24) | (at(1) << 16) | (at(2) << 8) | at(3)) >>> 0;
	if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) return 'Mach-O executables and Java classes are not allowed';
	if (at(0) === 0x23 && at(1) === 0x21) return 'Scripts are not allowed';
	// Text sniff (UTF-8, optional BOM, leading whitespace): HTML, SVG, XML.
	let text = '';
	for (let i = 0; i < Math.min(b.length, 1024); i++) text += String.fromCharCode(b[i]!);
	text = text.replace(/^\xef\xbb\xbf/, '').replace(/^[\s\0]+/, '').toLowerCase();
	if (/^<(!doctype\s+html|html|head|body|script|iframe|svg|\?xml|object|embed|meta|link|style|title|a\s|img\s|div|table|!--)/.test(text)) return 'HTML, SVG and XML documents are not allowed';
	if (/<script[\s>]/.test(text) || /<svg[\s>]/.test(text)) return 'HTML, SVG and XML documents are not allowed';
	return null;
}

export function attachmentPath(issueNumber: number, file: string): string {
	return `items/${issueNumber}/${file}`;
}

/** Display name of a stored file (drops the uuid prefix). */
export function displayName(file: string): string {
	return file.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/, '');
}

/** Worker proxy path, relative to the app origin. */
export function proxyUrl(owner: string, repo: string, issueNumber: number, file: string): string {
	return `/api/attachments/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${issueNumber}/${encodeURIComponent(file)}`;
}

export function githubUrl(owner: string, repo: string, issueNumber: number, file: string): string {
	return `https://github.com/${owner}/${repo}/blob/${ATTACHMENTS_BRANCH}/${attachmentPath(issueNumber, file)}?raw=true`;
}

/** `![name](url)` for images, `<video>`-friendly link for video, `[name](url)` for others. */
export function attachmentMarkdown(name: string, url: string, kind: AttachmentKind): string {
	const label = name.replace(/[[\]\\]/g, '');
	return kind === 'image' ? `![${label}](${url})` : `[${label}](${url})`;
}

export function toAttachment(owner: string, repo: string, issueNumber: number, file: string, size: number): Attachment {
	const name = displayName(file);
	const type = typeForName(file);
	const kind = kindForType(type);
	const gh = githubUrl(owner, repo, issueNumber, file);
	return { id: file, name, size, type, kind, url: proxyUrl(owner, repo, issueNumber, file), githubUrl: gh, markdown: attachmentMarkdown(name, gh, kind) };
}

const GH_ATTACHMENT_RE = new RegExp(
	String.raw`https://(?:github\.com/([\w.-]+)/([\w.-]+)/(?:blob|raw)/` +
		ATTACHMENTS_BRANCH +
		String.raw`|raw\.githubusercontent\.com/([\w.-]+)/([\w.-]+)/` +
		ATTACHMENTS_BRANCH +
		String.raw`)/items/(\d+)/([0-9a-f-]{36}-[A-Za-z0-9._-]{1,120})(?:\?raw=true)?`,
	'g'
);

/**
 * Rewrites GitHub attachment URLs (blob, raw, raw.githubusercontent.com) in Markdown or rendered HTML to
 * the Worker proxy, so private-repo files load in the app with the viewer's own token.
 */
export function rewriteAttachmentUrls(text: string): string {
	return text.replace(GH_ATTACHMENT_RE, (_m, o1, r1, o2, r2, n, file) => proxyUrl(o1 ?? o2, r1 ?? r2, Number(n), file));
}
