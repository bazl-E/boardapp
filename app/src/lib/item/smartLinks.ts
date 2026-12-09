/**
 * Smart links: bare links (the link text is the URL) to GitHub issues and pull requests and to our own
 * `/browse/KEY-123` pages render as chips with the item's key, title and state when we know the item.
 */
export type SmartRef = { kind: 'issue' | 'pull'; repo: string; number: number } | { kind: 'key'; key: string };

export function parseSmartUrl(href: string, origin = ''): SmartRef | null {
	const gh = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d+)\/?(?:[#?].*)?$/.exec(href);
	if (gh) return { kind: gh[2] === 'pull' ? 'pull' : 'issue', repo: gh[1]!, number: Number(gh[3]) };
	let path = href;
	if (origin && href.startsWith(origin)) path = href.slice(origin.length);
	const own = /^\/browse\/([A-Z][A-Z0-9]*(?:-[\w.-]+)?-\d+)\/?(?:[#?].*)?$/.exec(path);
	if (own) return { kind: 'key', key: own[1]! };
	return null;
}

export interface SmartTarget {
	key: string;
	title: string;
	state: 'OPEN' | 'CLOSED';
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Chip HTML for a link: known items show key, title and state; unknown GitHub links show `owner/repo#n`. */
export function chipHtml(ref: SmartRef, target: SmartTarget | null): string {
	if (target)
		return `<span class="smart-link" data-state="${target.state === 'CLOSED' ? 'done' : 'open'}"><span class="smart-key">${esc(target.key)}</span> ${esc(target.title)} <span class="smart-state">${target.state === 'CLOSED' ? 'Done' : 'Open'}</span></span>`;
	const label = ref.kind === 'key' ? ref.key : `${ref.repo}#${ref.number}`;
	return `<span class="smart-link"><span class="smart-key">${esc(label)}</span>${ref.kind === 'pull' ? ' pull request' : ''}</span>`;
}

/** Rewrites bare smart links in sanitised HTML (browser only; returns the input unchanged elsewhere). */
export function smartLinks(html: string, lookup: (ref: SmartRef) => SmartTarget | null): string {
	if (typeof document === 'undefined' || !/<a /.test(html)) return html;
	const t = document.createElement('template');
	t.innerHTML = html;
	let changed = false;
	for (const a of Array.from(t.content.querySelectorAll('a[href]'))) {
		const href = a.getAttribute('href') ?? '';
		if ((a.textContent ?? '').trim() !== href) continue;
		const ref = parseSmartUrl(href, location.origin);
		if (!ref) continue;
		a.innerHTML = chipHtml(ref, lookup(ref));
		changed = true;
	}
	return changed ? t.innerHTML : html;
}
