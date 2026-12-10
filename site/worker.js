// The website is static files: Cloudflare serves every file that exists before this script runs. The script only
// answers what no file matches:
// - a GitHub repository path (/owner/repo, /owner/repo/issues/12, /owner/repo/pull/12): forwards to the app's board
//   of that repository, so swapping github.com for this site's address in a repository link opens its issues as a
//   board (APP_URL, set by scripts/deploy-site.sh from the pages' boardapp-app-url meta tag);
// - anything else: the 404 page.

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
// The site's own folders and GitHub's own pages never name a repository owner.
const RESERVED = new Set(['assets', 'help', 'about', 'features', 'pricing', 'login', 'logout', 'settings', 'orgs', 'organizations', 'marketplace', 'sponsors', 'topics', 'explore', 'search', 'notifications', 'new']);

/** The app path for a repository path of github.com, or null. */
export function repoTarget(pathname) {
	const parts = pathname.split('/').filter(Boolean);
	if (parts.length < 2) return null;
	const [owner, rawRepo, kind, num] = parts;
	const repo = rawRepo.replace(/\.git$/i, '');
	if (!OWNER.test(owner) || !REPO.test(repo) || RESERVED.has(owner.toLowerCase())) return null;
	const issue = (kind === 'issues' || kind === 'pull') && /^\d{1,8}$/.test(num ?? '') ? `/issues/${num}` : '';
	return `/gh/${owner}/${repo}${issue}`;
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const app = String(env.APP_URL ?? '').replace(/\/+$/, '');
		const target = request.method === 'GET' || request.method === 'HEAD' ? repoTarget(url.pathname) : null;
		if (target && /^https?:\/\/[^/]+$/.test(app)) return Response.redirect(app + target, 302);
		const page = await env.ASSETS.fetch(new Request(new URL('/404', url)));
		return new Response(request.method === 'HEAD' ? null : page.body, { status: 404, headers: page.headers });
	}
};
