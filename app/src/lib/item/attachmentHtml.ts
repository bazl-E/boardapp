import { proxyUrl, rewriteAttachmentUrls, type Attachment } from '@boardapp/shared/attachments';
import { sanitize } from './sanitize';
import { smartLinks, type SmartRef, type SmartTarget } from './smartLinks';

const VIDEO_RE = /\.(mp4|m4v|webm|mov|ogv)(\?|#|$)/i;

/**
 * Rendered description or comment HTML, ready for {@html}: sanitised, GitHub attachment URLs pointed at the
 * Worker proxy (so private repos load), known attachments pointed at their `url` (a blob: URL in mock mode),
 * and links to videos turned into a video player.
 */
export function renderBody(html: string, attachments: readonly Attachment[] = [], smart?: (ref: SmartRef) => SmartTarget | null): string {
	const out = renderMedia(html, attachments);
	// Smart links run on the sanitised result and only insert escaped text (smartLinks.ts).
	return smart ? smartLinks(out, smart) : out;
}

function renderMedia(html: string, attachments: readonly Attachment[]): string {
	let out = rewriteAttachmentUrls(sanitize(html));
	for (const a of attachments) {
		const m = /^\/api\/attachments\/[^/]+\/[^/]+\/\d+\/[^/]+$/.test(a.url) ? null : proxyOf(a);
		if (m && a.url) out = out.split(m).join(a.url);
	}
	if (typeof document === 'undefined' || !/<a /.test(out)) return out;
	const t = document.createElement('template');
	t.innerHTML = out;
	let changed = false;
	for (const link of Array.from(t.content.querySelectorAll('a[href]'))) {
		const href = link.getAttribute('href') ?? '';
		const known = attachments.find((a) => a.url === href);
		const isVideo = known ? known.kind === 'video' : (href.startsWith('/api/attachments/') || href.startsWith('blob:')) && VIDEO_RE.test(href);
		if (!isVideo) continue;
		const v = document.createElement('video');
		v.setAttribute('src', href);
		v.setAttribute('controls', '');
		v.setAttribute('preload', 'metadata');
		v.setAttribute('aria-label', link.textContent || 'Video');
		v.className = 'max-h-80 max-w-full rounded-sm';
		link.replaceWith(v);
		changed = true;
	}
	return changed ? t.innerHTML : out;
}

/** The proxy path an attachment's github.com Markdown link is rewritten to. */
function proxyOf(a: Attachment): string | null {
	const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/[^/]+\/items\/(\d+)\/(.+?)(\?raw=true)?$/.exec(a.githubUrl);
	return m ? proxyUrl(m[1]!, m[2]!, Number(m[3]), m[4]!) : null;
}
