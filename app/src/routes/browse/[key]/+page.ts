// Jira-style links: /browse/APP-123 (or APP-web-123) opens the item page; signed out, it goes to sign-in and back.
import { redirect } from '@sveltejs/kit';
import { api } from '#lib/api.js';
import { commentAnchor, resolveBrowse } from '#lib/share/links.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const r = await resolveBrowse(params.key, api);
	// A comment link (/browse/APP-123#comment-IC_x): keep the anchor, so the item page scrolls to the comment.
	// The hash is never sent to the server, so it is read from the address bar on a fresh page load.
	const hash = typeof location !== 'undefined' && location.pathname.startsWith('/browse/') ? commentAnchor(location.hash) : '';
	if (r.kind === 'redirect') redirect(307, r.to + hash);
	if (r.kind === 'signin') redirect(307, r.to);
	return { key: r.key, reason: r.reason };
};
