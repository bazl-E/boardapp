import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPreviewBot, linkPreviewResponse, plainSnippet, repoFromPath, repoPreview, ticketKeyFromPath, ticketPreview } from '../src/link-preview';
import { mockGitHub } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const SLACK = 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

let n = 0;
/** A space with its repositories (owner/name), with a key no other test uses. */
async function space(key: string, repos: string[]): Promise<string> {
	const id = `sp_lp_${++n}`;
	await env.DB.prepare(
		"insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key) values (?1, ?2, 'acme', 'Organization', ?3, ?4)"
	)
		.bind(id, `PVT_lp_${n}`, 9000 + n, key)
		.run();
	for (const [i, full] of repos.entries())
		await env.DB.prepare('insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, ?3)').bind(id, `R_lp_${n}_${i}`, full).run();
	return id;
}

const issue = {
	title: 'Fix sign-in redirect',
	state: 'open',
	body: '## Steps\n\n1. Open the **board** while signed out\n2. See [the bug](https://x.example)\n\n```js\nsecret()\n```',
	assignees: [{ login: 'ann' }],
	labels: [{ name: 'bug' }, { name: 'priority:high' }]
};

function fakeFetch(reply: () => Response) {
	const calls: { url: string; auth: string | null }[] = [];
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = new Request(input as RequestInfo, init);
		calls.push({ url: req.url, auth: req.headers.get('authorization') });
		return reply();
	}) as typeof fetch;
	return { f, calls };
}

const PAGE = `<!doctype html><html><head><title>boardapp</title><meta name="description" content="Boards" /><meta property="og:type" content="website" /><meta property="og:title" content="boardapp" /><meta property="og:description" content="Boards" /><meta property="og:image" content="https://app.example/og.png" /><meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" /><meta name="twitter:card" content="summary_large_image" /></head><body></body></html>`;
const withAssets = () => ({ ...env, ASSETS: { fetch: async () => new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } }) as unknown as typeof env;

describe('link previews: which requests get one', () => {
	it('reads the ticket key from item and browse links, and nothing else', () => {
		expect(ticketKeyFromPath('/s/APP/item/12')).toBe('APP-12');
		expect(ticketKeyFromPath('/s/app/item/web-12')).toBe('APP-web-12');
		expect(ticketKeyFromPath('/s/APP/item/boardapp-sandbox-2-1/')).toBe('APP-boardapp-sandbox-2-1');
		expect(ticketKeyFromPath('/browse/app-web-12')).toBe('APP-web-12');
		expect(ticketKeyFromPath('/browse/APP-7')).toBe('APP-7');
		for (const p of ['/s/APP/board', '/s/APP/item/abc', '/browse/nope', '/s/APP/item/12/extra', '/browse/APP-0', '/'])
			expect(ticketKeyFromPath(p), p).toBeNull();
	});

	it('tells preview bots from people', () => {
		for (const ua of [SLACK, 'facebookexternalhit/1.1', 'Twitterbot/1.0', 'WhatsApp/2.23', 'Mozilla/5.0 (compatible; Discordbot/2.0)', 'TelegramBot (like TwitterBot)', 'Mozilla/5.0 ... SkypeUriPreview Preview/0.5'])
			expect(isPreviewBot(ua), ua).toBe(true);
		for (const ua of [CHROME, '', null]) expect(isPreviewBot(ua)).toBe(false);
	});

	it('turns Markdown into one plain line', () => {
		expect(plainSnippet(issue.body)).toBe('Steps Open the board while signed out See the bug');
		expect(plainSnippet('x'.repeat(400), 50)).toHaveLength(50);
		expect(plainSnippet(null)).toBe('');
	});
});

describe('link previews: what they show', () => {
	it('a public issue: key, title, state, assignee, labels and the start of its text, asked with the app credentials', async () => {
		await space('PUBA', ['acme/web']);
		const { f, calls } = fakeFetch(() => Response.json(issue));
		const p = await ticketPreview(env, 'PUBA-12', undefined, f);
		expect(p.public).toBe(true);
		expect(p.title).toBe('PUBA-12: Fix sign-in redirect');
		expect(p.description).toBe('Open in acme/web, assigned to ann. Labels: bug. Steps Open the board while signed out See the bug');
		expect(calls).toHaveLength(1);
		expect(calls[0]!.url).toBe('https://api.github.com/repos/acme/web/issues/12');
		expect(calls[0]!.auth).toBe('Basic ' + btoa('test:test'));
	});

	it('a private or missing issue: only the key, never a title', async () => {
		await space('PRVA', ['acme/secret']);
		const { f } = fakeFetch(() => new Response('{"message":"Not Found"}', { status: 404 }));
		const p = await ticketPreview(env, 'PRVA-3', undefined, f);
		expect(p).toEqual({ title: 'PRVA-3 on boardapp', description: 'A work item on boardapp. Sign in with GitHub to open it.', public: false });
	});

	it('two spaces with the same key, an unknown repository or an ambiguous number: only the key, and GitHub is not asked', async () => {
		await space('DUPA', ['acme/one']);
		await space('DUPA', ['other/two']);
		await space('MULA', ['acme/web', 'acme/api']);
		const { f, calls } = fakeFetch(() => Response.json(issue));
		for (const key of ['DUPA-1', 'MULA-nope-4', 'MULA-4', 'NONE-1']) expect((await ticketPreview(env, key, undefined, f)).public, key).toBe(false);
		expect(calls).toHaveLength(0);
	});

	it('a key with the repository name finds that repository of the space', async () => {
		await space('MULB', ['acme/web', 'acme/api-server']);
		const { f, calls } = fakeFetch(() => Response.json({ ...issue, title: 'Rate limits' }));
		expect((await ticketPreview(env, 'MULB-api-server-9', undefined, f)).title).toBe('MULB-api-server-9: Rate limits');
		expect(calls[0]!.url).toBe('https://api.github.com/repos/acme/api-server/issues/9');
	});

	it('GitHub refusing (rate limit) gives only the key; a closed issue says how it was closed', async () => {
		await space('LIMA', ['acme/web']);
		expect((await ticketPreview(env, 'LIMA-1', undefined, fakeFetch(() => new Response('', { status: 403 })).f)).public).toBe(false);
		const closed = await ticketPreview(env, 'LIMA-2', undefined, fakeFetch(() => Response.json({ ...issue, state: 'closed', state_reason: 'not_planned', assignees: [] })).f);
		expect(closed.description).toMatch(/^Closed as not planned in acme\/web, unassigned\./);
		const pr = await ticketPreview(env, 'LIMA-3', undefined, fakeFetch(() => Response.json({ ...issue, state: 'closed', pull_request: { merged_at: '2026-12-01T00:00:00Z' } })).f);
		expect(pr.description).toMatch(/^Merged pull request in acme\/web, assigned to ann\./);
	});

	it('answers are cached: the second preview does not ask GitHub again', async () => {
		await space('CACA', ['acme/web']);
		const { f, calls } = fakeFetch(() => Response.json(issue));
		await ticketPreview(env, 'CACA-5', undefined, f);
		const again = await ticketPreview(env, 'CACA-5', undefined, f);
		expect(again.title).toBe('CACA-5: Fix sign-in redirect');
		expect(calls).toHaveLength(1);
	});
});

describe('link previews: the page', () => {
	it("a bot gets the app's page with the ticket's tags, a small card and noindex", async () => {
		await space('PAGA', ['acme/web']);
		mockGitHub().on('GET', '/repos/acme/web/issues/4', issue);
		const res = await linkPreviewResponse(new Request('https://app.example/s/PAGA/item/4', { headers: { 'user-agent': SLACK } }), withAssets());
		const html = await res!.text();
		expect(html).toContain('<title>PAGA-4: Fix sign-in redirect</title>');
		expect(html).toContain('<meta property="og:title" content="PAGA-4: Fix sign-in redirect" />');
		expect(html).toContain('<meta property="og:image" content="https://app.example/icon-512.png" />');
		expect(html).toContain('<meta name="twitter:card" content="summary" />');
		expect(html).toContain('<meta property="og:url" content="https://app.example/s/PAGA/item/4" />');
		expect(html).toContain('<meta name="robots" content="noindex" />');
		expect(html).toContain('<meta property="og:type" content="article" />');
	});

	it("a private ticket's page never carries its title", async () => {
		await space('PAGB', ['acme/secret']);
		mockGitHub().on('GET', '/repos/acme/secret/issues/8', new Response('', { status: 404 }));
		const res = await linkPreviewResponse(new Request('https://app.example/browse/PAGB-8', { headers: { 'user-agent': 'facebookexternalhit/1.1' } }), withAssets());
		const html = await res!.text();
		expect(html).toContain('<meta property="og:title" content="PAGB-8 on boardapp" />');
		expect(html).not.toContain('Fix sign-in redirect');
	});

	it('people, other pages and other methods are left alone (the app is served as usual)', async () => {
		const e = withAssets();
		expect(await linkPreviewResponse(new Request('https://app.example/s/PAGA/item/4', { headers: { 'user-agent': CHROME } }), e)).toBeNull();
		expect(await linkPreviewResponse(new Request('https://app.example/s/PAGA/board', { headers: { 'user-agent': SLACK } }), e)).toBeNull();
		expect(await linkPreviewResponse(new Request('https://app.example/s/PAGA/item/4', { method: 'POST', headers: { 'user-agent': SLACK } }), e)).toBeNull();
	});
});

describe('link previews: repository boards', () => {
	it('reads the repository and issue from board links, and nothing else', () => {
		expect(repoFromPath('/gh/acme/web')).toEqual({ owner: 'acme', repo: 'web', n: null });
		expect(repoFromPath('/gh/acme/web.js/issues/12')).toEqual({ owner: 'acme', repo: 'web.js', n: 12 });
		expect(repoFromPath('/gh/acme/web/pull/3/')).toEqual({ owner: 'acme', repo: 'web', n: 3 });
		for (const p of ['/gh/acme', '/gh/-acme/web', '/gh/acme/web/issues', '/gh/acme/web/tree/main', '/s/APP/board']) expect(repoFromPath(p), p).toBeNull();
	});

	it('a public repository: its name and description; a private one: only the name', async () => {
		const pub = fakeFetch(() => Response.json({ full_name: 'acme/rp-pub', description: 'The web app', private: false }));
		const p = await repoPreview(env, 'acme', 'rp-pub', null, undefined, pub.f);
		expect(p).toEqual({ title: 'acme/rp-pub: issues as a board', description: 'The web app. See its GitHub issues as a board: to do, in progress and done.', public: true });
		expect(pub.calls[0]!.url).toBe('https://api.github.com/repos/acme/rp-pub');
		expect(pub.calls[0]!.auth).toBe('Basic ' + btoa('test:test'));
		const priv = await repoPreview(env, 'acme', 'rp-priv', null, undefined, fakeFetch(() => new Response('', { status: 404 })).f);
		expect(priv).toMatchObject({ title: 'acme/rp-priv on boardapp', public: false });
	});

	it('an issue of a public repository reads like a ticket preview', async () => {
		const p = await repoPreview(env, 'acme', 'rp-iss', 12, undefined, fakeFetch(() => Response.json(issue)).f);
		expect(p.title).toBe('acme/rp-iss#12: Fix sign-in redirect');
		expect(p.description).toMatch(/^Open in acme\/rp-iss, assigned to ann\./);
	});

	it('a bot on a board link gets the repository tags; people get the app', async () => {
		mockGitHub().on('GET', '/repos/acme/rp-page', { full_name: 'acme/rp-page', description: null, private: false });
		const res = await linkPreviewResponse(new Request('https://app.example/gh/acme/rp-page', { headers: { 'user-agent': SLACK } }), withAssets());
		const html = await res!.text();
		expect(html).toContain('<meta property="og:title" content="acme/rp-page: issues as a board" />');
		expect(html).toContain('<meta property="og:url" content="https://app.example/gh/acme/rp-page" />');
		expect(await linkPreviewResponse(new Request('https://app.example/gh/acme/rp-page', { headers: { 'user-agent': CHROME } }), withAssets())).toBeNull();
	});
});
