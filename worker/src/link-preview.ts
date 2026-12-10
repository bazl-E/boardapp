import { parseKey, resolveKey, type KeyRepo } from '@boardapp/shared';
import type { Env } from './env';

/**
 * Link previews for ticket links (`/s/:key/item/:segment` and `/browse/:key`).
 *
 * Chat apps (Slack, Teams, WhatsApp, iMessage, Discord...) open a shared link with their own bot and read the page's
 * Open Graph tags. The app is a single-page app, so without this every ticket link shows the general boardapp card.
 * Here the Worker answers those bots with the ticket's own tags; everyone else gets the app exactly as before.
 *
 * The bots are not signed in, so a preview only uses what GitHub shows the whole world. GitHub is asked with the OAuth
 * app's own client id and secret, which raise the rate limit but cannot read anything private:
 * - an issue in a public repository: its title, state, assignees, labels, repository and the start of its text;
 * - a private repository, an unknown or ambiguous key, or any error: only the key from the link, never a title.
 * Answers are cached for 10 minutes (1 minute after an error) in the Cloudflare cache of that location.
 */

/** User agents of link-preview bots (a visitor is never one of these). */
const PREVIEW_BOT =
	/Slackbot|Slack-ImgProxy|facebookexternalhit|Facebot|Twitterbot|WhatsApp|TelegramBot|Discordbot|LinkedInBot|SkypeUriPreview|MicrosoftPreview|Teams\/|Applebot|redditbot|Mastodon|Pinterestbot|vkShare|Embedly|Iframely|Google-PageRenderer|GoogleOther|Googlebot|bingbot|DuckDuckBot|Mattermost|Zulip|Bluesky|Cardyb|KakaoTalk|Viber|Snapchat|Rocket\.Chat|Signal|Nextcloud|Element|Synapse|matrix|Line\//i;

export function isPreviewBot(userAgent: string | null): boolean {
	return !!userAgent && PREVIEW_BOT.test(userAgent);
}

/** The ticket key a path points at (`APP-12` or `APP-web-12`), or null for any other path. */
export function ticketKeyFromPath(pathname: string): string | null {
	let m = /^\/s\/([A-Za-z][A-Za-z0-9]{1,9})\/item\/([A-Za-z0-9._%-]+)\/?$/.exec(pathname);
	if (m) {
		const seg = safeDecode(m[2]!);
		return seg && /^(?:[A-Za-z0-9._-]+-)?\d+$/.test(seg) ? `${m[1]!.toUpperCase()}-${seg}` : null;
	}
	m = /^\/browse\/([A-Za-z0-9._%-]+)\/?$/.exec(pathname);
	if (m) {
		const p = parseKey(safeDecode(m[1]!) ?? '');
		return p ? `${p.spaceKey}-${p.repoName ? `${p.repoName}-` : ''}${p.number}` : null;
	}
	return null;
}

function safeDecode(s: string): string | null {
	try {
		return decodeURIComponent(s);
	} catch {
		return null;
	}
}

export interface TicketPreview {
	title: string;
	description: string;
	/** True when the details come from a public issue. */
	public: boolean;
}

interface GhIssue {
	title?: string;
	state?: string;
	state_reason?: string | null;
	body?: string | null;
	assignees?: { login: string }[];
	labels?: ({ name?: string } | string)[];
	pull_request?: { merged_at?: string | null } | null;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** The first readable line of an issue's Markdown, without markup. */
export function plainSnippet(body: string | null | undefined, max = 180): string {
	if (!body) return '';
	const text = body
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.split('\n')
		.map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s*|\d+\.\s+)/, '').replace(/[*_`~]/g, '').trim())
		.filter((l) => l && !/^(-{3,}|={3,}|\|)/.test(l))
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
	return clip(text, max);
}

export function genericPreview(key: string): TicketPreview {
	return { title: `${key} on boardapp`, description: 'A work item on boardapp. Sign in with GitHub to open it.', public: false };
}

export function publicPreview(key: string, repoFullName: string, issue: GhIssue): TicketPreview {
	const merged = !!issue.pull_request?.merged_at;
	const state =
		issue.state === 'closed'
			? merged
				? 'Merged'
				: issue.state_reason === 'not_planned'
				? 'Closed as not planned'
				: issue.state_reason === 'duplicate'
					? 'Closed as a duplicate'
					: 'Closed'
			: 'Open';
	const who = (issue.assignees ?? []).map((a) => a.login).slice(0, 3);
	const labels = (issue.labels ?? [])
		.map((l) => (typeof l === 'string' ? l : (l.name ?? '')))
		.filter((n) => n && !n.includes(':'))
		.slice(0, 3);
	const facts = [`${state}${issue.pull_request ? ' pull request' : ''} in ${repoFullName}`, who.length ? `assigned to ${who.join(', ')}` : 'unassigned'];
	let description = facts.join(', ') + '.';
	if (labels.length) description += ` Labels: ${labels.join(', ')}.`;
	const snippet = plainSnippet(issue.body);
	if (snippet) description += ` ${snippet}`;
	return { title: clip(`${key}: ${issue.title ?? ''}`.trim(), 120), description: clip(description, 300), public: true };
}

/** The preview for a ticket key: cached, then D1 (space and repositories), then GitHub's public API. */
export async function ticketPreview(env: Env, key: string, ctx?: { waitUntil(p: Promise<unknown>): void }, fetcher: typeof fetch = fetch): Promise<TicketPreview> {
	const parsed = parseKey(key);
	if (!parsed) return genericPreview(key);
	const cacheKey = new Request(`https://link-preview.boardapp.invalid/v1/${encodeURIComponent(key.toUpperCase())}`);
	const cache = typeof caches !== 'undefined' ? caches.default : null;
	const hit = cache ? await cache.match(cacheKey) : undefined;
	if (hit) return (await hit.json()) as TicketPreview;

	let preview = genericPreview(key);
	let ttl = 600;
	try {
		// Space keys are unique per owner, not across owners: with two spaces of the same key, say nothing more.
		const spaces = (await env.DB.prepare('select id from spaces where upper(key) = ?1 limit 2').bind(parsed.spaceKey).all<{ id: string }>()).results;
		if (spaces.length === 1) {
			const rows = (await env.DB.prepare('select repo_node_id, repo_full_name from space_repos where space_id = ?1').bind(spaces[0]!.id).all<{ repo_node_id: string; repo_full_name: string }>()).results;
			const repos: KeyRepo[] = rows.map((r) => ({ id: r.repo_node_id, name: r.repo_full_name.split('/')[1] ?? r.repo_full_name }));
			const target = resolveKey(parsed, { key: parsed.spaceKey, repos });
			const full = target && rows.find((r) => r.repo_node_id === target.repoId)?.repo_full_name;
			if (target && full && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(full)) {
				const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'user-agent': 'boardapp-link-preview', 'x-github-api-version': '2022-11-28' };
				// The OAuth app's own credentials: a higher rate limit for public data, and no access to anything private.
				if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) headers.authorization = 'Basic ' + btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`);
				const res = await fetcher(`https://api.github.com/repos/${full}/issues/${target.number}`, { headers });
				if (res.ok) preview = publicPreview(key, full, (await res.json()) as GhIssue);
				else if (res.status !== 404 && res.status !== 410) ttl = 60; // rate limit or GitHub trouble: try again soon
			}
		}
	} catch (e) {
		console.warn('link preview failed', e instanceof Error ? e.name : 'error');
		ttl = 60;
	}
	if (cache) {
		const put = cache.put(cacheKey, new Response(JSON.stringify(preview), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttl}` } }));
		if (ctx) ctx.waitUntil(put);
		else await put;
	}
	return preview;
}

/**
 * For a preview bot on a ticket link: the app's page with the ticket's tags. Null for anything else, so the caller
 * serves the page as usual.
 */
export async function linkPreviewResponse(request: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response | null> {
	if (request.method !== 'GET' && request.method !== 'HEAD') return null;
	const url = new URL(request.url);
	const key = ticketKeyFromPath(url.pathname);
	if (!key || !isPreviewBot(request.headers.get('user-agent'))) return null;
	const page = await env.ASSETS.fetch(request);
	if (!page.ok || !(page.headers.get('content-type') ?? '').includes('text/html')) return null;
	const p = await ticketPreview(env, key, ctx);
	const origin = url.origin;
	const set = (value: string) => ({ element: (el: Element) => void el.setAttribute('content', value) });
	return new HTMLRewriter()
		.on('title', { element: (el) => void el.setInnerContent(p.title) })
		.on('meta[name="description"]', set(p.description))
		.on('meta[property="og:title"]', set(p.title))
		.on('meta[property="og:description"]', set(p.description))
		.on('meta[property="og:type"]', set('article'))
		// A ticket gets the small square card with the app icon, like other trackers' ticket links.
		.on('meta[property="og:image"]', set(`${origin}/icon-512.png`))
		.on('meta[property="og:image:width"]', set('512'))
		.on('meta[property="og:image:height"]', set('512'))
		.on('meta[name="twitter:card"]', set('summary'))
		.on('head', {
			element: (el) =>
				void el.append(`<meta property="og:url" content="${escapeAttr(origin + url.pathname)}" /><meta name="robots" content="noindex" />`, { html: true })
		})
		.transform(page);
}

function escapeAttr(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
