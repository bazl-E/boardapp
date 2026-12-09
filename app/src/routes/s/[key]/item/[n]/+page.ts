// Records the item in "Recently viewed" (For you page) on every open of /s/[key]/item/[n], including /browse links.
import { keyFromRoute, recordRecentView } from '#lib/foryou/recent.js';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params, url }) => {
	const key = keyFromRoute(params.key, params.n);
	if (key) recordRecentView({ key, spaceKey: params.key.toUpperCase(), href: url.pathname });
	return {};
};
