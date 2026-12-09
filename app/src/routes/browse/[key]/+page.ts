// Jira-style links: /browse/APP-123 (or APP-web-123) opens the item page; signed out, it goes to sign-in and back.
import { redirect } from '@sveltejs/kit';
import { api } from '$lib/api';
import { resolveBrowse } from '$lib/share/links';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const r = await resolveBrowse(params.key, api);
	if (r.kind === 'redirect' || r.kind === 'signin') redirect(307, r.to);
	return { key: r.key, reason: r.reason };
};
