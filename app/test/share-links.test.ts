import { describe, expect, it } from 'vitest';
import { ApiRequestError, createApiClient } from '@boardapp/shared';
import { browsePath, browseUrl, githubIssueUrl, markdownLink, resolveBrowse } from '../src/lib/share/links';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';

describe('share links', () => {
	it('builds Jira-style browse URLs', () => {
		expect(browseUrl('APP-123', 'https://board.example')).toBe('https://board.example/browse/APP-123');
		expect(browseUrl('APP-web-7', 'https://board.example/')).toBe('https://board.example/browse/APP-web-7');
		expect(browsePath('APP-1')).toBe('/browse/APP-1');
	});

	it('Markdown links escape the title and keep the URL intact', () => {
		expect(markdownLink('APP-1', 'Fix [login] page', 'https://b.example/browse/APP-1')).toBe('[APP-1: Fix \\[login\\] page](https://b.example/browse/APP-1)');
		expect(markdownLink('APP-1', '  multi\n line ', 'https://b.example/x (1)')).toBe('[APP-1: multi line](https://b.example/x%20(1%29)');
		expect(markdownLink('APP-1', '', 'u')).toBe('[APP-1](u)');
	});

	it('GitHub issue URL from owner/name', () => {
		expect(githubIssueUrl('acme/web', 12)).toBe('https://github.com/acme/web/issues/12');
	});
});

describe('/browse/[key] resolution', () => {
	const setup = () => {
		const server = new MockServer();
		return { server, api: createApiClient(createMockFetch(server, { latency: 0 })) };
	};

	it('a known key goes to the item page in its space', async () => {
		const { api } = setup();
		expect(await resolveBrowse('APP-12', api)).toEqual({ kind: 'redirect', to: '/s/APP/item/12' });
		expect(await resolveBrowse('app-12', api)).toEqual({ kind: 'redirect', to: '/s/APP/item/12' });
	});

	it('bad keys, unknown spaces and unknown numbers show the not-found state', async () => {
		const { api } = setup();
		expect(await resolveBrowse('hello', api)).toMatchObject({ kind: 'notfound', reason: 'bad_key' });
		expect(await resolveBrowse('APP-0', api)).toMatchObject({ kind: 'notfound', reason: 'bad_key' });
		expect(await resolveBrowse('NOPE-1', api)).toMatchObject({ kind: 'notfound', reason: 'no_space' });
		// A dead number goes to the item page, which shows its own not-found state (no second lookup here).
		expect(await resolveBrowse('APP-99999', api)).toEqual({ kind: 'redirect', to: '/s/APP/item/99999' });
	});

	it('signed out: sign in first, keeping the browse link as next', async () => {
		const { api, server } = setup();
		server.signedIn = false;
		expect(await resolveBrowse('APP-12', api)).toEqual({ kind: 'signin', to: '/?next=%2Fbrowse%2FAPP-12' });
	});

	it('multi-repo keys pass the repo along and keep it in the route', async () => {
		const calls: string[] = [];
		const fake = (async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url);
			if (url.endsWith('/spaces')) return Response.json({ spaces: [{ id: 'S1', key: 'APP' }] });
			return Response.json({ id: 'I1' });
		}) as typeof fetch;
		const r = await resolveBrowse('APP-web-7', createApiClient(fake));
		expect(r).toEqual({ kind: 'redirect', to: '/s/APP/item/web-7' });
		// Only the space list: the item page fetches the item once.
		expect(calls).toEqual(['/api/spaces']);
	});

	it('other errors are not hidden as not-found', async () => {
		const fake = (async () => Response.json({ error: { code: 'github_error', message: 'x' } }, { status: 502 })) as typeof fetch;
		await expect(resolveBrowse('APP-1', createApiClient(fake))).rejects.toBeInstanceOf(ApiRequestError);
	});
});
