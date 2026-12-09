import DOMPurify from 'dompurify';

/** Sanitise GitHub's rendered HTML before {@html}. Links open in a new tab. */
export function sanitize(html: string): string {
	const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input'], FORBID_ATTR: ['style'] });
	return clean.replace(/<a /g, '<a target="_blank" rel="noopener noreferrer" ');
}
