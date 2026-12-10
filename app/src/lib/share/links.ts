import { parseKey, routeFromKey, type ApiClient } from '@boardapp/shared';

/**
 * Share links (Jira style): `<APP_URL>/browse/APP-123` (or `APP-web-123` in multi-repo spaces). The browse route
 * resolves the key to `/s/APP/item/123` after sign-in.
 */

/** The app's public origin: the page's own origin (the Worker serves the app and API from one origin). */
export function appOrigin(loc: { origin: string } | undefined = typeof location !== 'undefined' ? location : undefined): string {
	return loc?.origin ?? '';
}

export function browsePath(key: string): string {
	return `/browse/${encodeURIComponent(key)}`;
}

export function browseUrl(key: string, origin = appOrigin()): string {
	return origin.replace(/\/+$/, '') + browsePath(key);
}

/** Link to one comment: `/browse/APP-123#comment-<id>`; the item page scrolls to it and highlights it. */
export function commentUrl(key: string, commentId: string, origin = appOrigin()): string {
	return `${browseUrl(key, origin)}#comment-${encodeURIComponent(commentId)}`;
}

/** `#comment-<id>` when the hash is a comment anchor, else ''. */
export function commentAnchor(hash: string | null | undefined): string {
	return /^#comment-[A-Za-z0-9_=-]{1,100}$/.test(hash ?? '') ? hash! : '';
}

/** `[APP-123: Title](url)`, with Markdown-significant characters in the title escaped. */
export function markdownLink(key: string, title: string, url: string): string {
	const t = title.replace(/([\\[\]])/g, '\\$1').replace(/\s+/g, ' ').trim();
	return `[${key}${t ? `: ${t}` : ''}](${url.replace(/\)/g, '%29').replace(/ /g, '%20')})`;
}

/** github.com issue URL from `owner/name` and the issue number (when the item has no `url`). */
export function githubIssueUrl(repoName: string, number: number): string {
	return `https://github.com/${repoName}/issues/${number}`;
}

/** Copy text with the async clipboard API, falling back to a hidden textarea. Resolves false when both fail. */
export async function copyText(text: string): Promise<boolean> {
	try {
		if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		/* permission denied: try the fallback */
	}
	if (typeof document === 'undefined') return false;
	const ta = document.createElement('textarea');
	ta.value = text;
	ta.setAttribute('readonly', '');
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	let ok = false;
	try {
		ok = document.execCommand('copy');
	} catch {
		ok = false;
	}
	ta.remove();
	return ok;
}

export type BrowseResult =
	| { kind: 'redirect'; to: string }
	| { kind: 'signin'; to: string }
	| { kind: 'notfound'; key: string; reason: 'bad_key' | 'no_space' | 'no_item' };

/**
 * Resolves `/browse/<key>`: the space by key (GET /spaces, from the app's own database), then straight to the item
 * page, which shows a loading skeleton while it fetches the item and its own not-found state for a dead number.
 * (Looking the item up here as well doubled the wait, behind a blank page: up to 20 s in a two-repo space on real
 * GitHub.) Signed out: back to sign-in with `next` kept.
 */
export async function resolveBrowse(rawKey: string, api: ApiClient): Promise<BrowseResult> {
	const key = decodeURIComponent(rawKey).trim();
	const parsed = parseKey(key);
	const segment = routeFromKey(key);
	if (!parsed || !segment) return { kind: 'notfound', key, reason: 'bad_key' };
	const next = browsePath(`${parsed.spaceKey}-${parsed.repoName ? parsed.repoName + '-' : ''}${parsed.number}`);
	try {
		const { spaces } = await api('GET /spaces');
		const space = spaces.find((s) => s.key.toUpperCase() === parsed.spaceKey);
		if (!space) return { kind: 'notfound', key, reason: 'no_space' };
		return { kind: 'redirect', to: `/s/${encodeURIComponent(space.key)}/item/${encodeURIComponent(segment)}` };
	} catch (e) {
		const status = (e as { status?: number }).status;
		if (status === 401) return { kind: 'signin', to: `/?next=${encodeURIComponent(next)}` };
		if (status === 404) return { kind: 'notfound', key, reason: 'no_item' };
		throw e;
	}
}
