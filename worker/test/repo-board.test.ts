import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyRepoWrite, repoColumn, repoMove, type RepoBoard, type RepoIssue, type RepoIssueDetail, type RepoIssuePage } from '@boardapp/shared/repoBoard';
import { searchQuery, searchText } from '../src/handlers/repo-board';
import { call, json, mockGitHub, signIn, type RestCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

let n = 0;
/** A repository name no other test uses (the public cache is shared within the file). */
const uniq = (base = 'web') => `${base}-${++n}`;

const repoJson = (name: string, extra: Record<string, unknown> = {}) => ({
	name,
	full_name: `acme/${name}`,
	owner: { login: 'acme', avatar_url: 'https://avatars.example/acme' },
	description: 'The web app',
	private: false,
	html_url: `https://github.com/acme/${name}`,
	has_issues: true,
	...extra
});
const gi = (number: number, extra: Record<string, unknown> = {}) => ({
	number,
	title: `Issue ${number}`,
	state: 'open',
	state_reason: null,
	assignees: [],
	labels: [],
	milestone: null,
	comments: 0,
	user: { login: 'ann', avatar_url: null },
	created_at: '2026-12-01T00:00:00Z',
	updated_at: '2026-12-02T00:00:00Z',
	closed_at: null,
	html_url: `https://github.com/acme/x/issues/${number}`,
	...extra
});

/** The repository and its labels. */
function repoOnly(name: string, repo = repoJson(name), labels: unknown[] = [{ name: 'bug', color: 'd73a4a' }, { name: 'docs' }]) {
	return mockGitHub()
		.on('GET', `/repos/acme/${name}`, repo)
		.on('GET', new RegExp(`^/repos/acme/${name}/labels`), labels)
		.on('GET', new RegExp(`^/repos/acme/${name}/milestones`), [{ title: 'v1.2' }]);
}
/** The issue list for one state, and GitHub's search for the totals. */
function lists(name: string, open: unknown[], closed: unknown[] = [], totals: Record<string, number> = {}) {
	return mockGitHub()
		.on('GET', new RegExp(`^/repos/acme/${name}/labels`), [{ name: 'In Progress' }, { name: 'bug' }])
		.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=open`), open)
		.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=closed`), closed)
		.on('GET', /^\/search\/issues\?/, (c) => ({ total_count: totals[/is%3A(open|closed)/.exec((c as RestCall).path)?.[1] ?? ''] ?? 0, items: [] }));
}
const page = async (path: string, cookie?: string) => {
	const res = await call(path, cookie ? { cookie } : {});
	expect(res.status, path).toBe(200);
	return (await res.json()) as RepoIssuePage;
};

describe('repository boards: the repository', () => {
	it('signed out: a public repository with its labels and open milestones, read with the app credentials', async () => {
		const name = uniq();
		const gh = repoOnly(name);
		const res = await call(`/api/gh/acme/${name}`);
		expect(res.status).toBe(200);
		const b = (await res.json()) as RepoBoard;
		expect(b.repo).toMatchObject({ fullName: `acme/${name}`, description: 'The web app', private: false, hasIssues: true });
		expect(b.labels).toEqual([{ name: 'bug', color: 'd73a4a' }, { name: 'docs', color: '' }]);
		expect(b.milestones).toEqual(['v1.2']);
		expect(b.viewer).toEqual({ signedIn: false, login: null, permission: 'none', space: null });
		expect((gh.calls as RestCall[]).map((c) => c.path).sort()).toEqual([
			`/repos/acme/${name}`,
			`/repos/acme/${name}/labels?per_page=100`,
			`/repos/acme/${name}/milestones?state=open&sort=due_on&per_page=100`
		]);
	});

	it('signed out: the answer is cached, so a second visitor costs GitHub nothing', async () => {
		const name = uniq();
		const gh = repoOnly(name);
		await call(`/api/gh/acme/${name}`);
		expect((await call(`/api/gh/acme/${name}`)).status).toBe(200);
		expect(gh.calls).toHaveLength(3);
	});

	it('signed out: a private or missing repository is a 404 that says to sign in, and is remembered briefly', async () => {
		const name = uniq();
		const missing = () => new Response('{"message":"Not Found"}', { status: 404 });
		const gh = mockGitHub().on('GET', new RegExp(`^/repos/acme/${name}`), missing);
		const res = await call(`/api/gh/acme/${name}`);
		expect(res.status).toBe(404);
		expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/private\. Sign in with GitHub/);
		expect((await call(`/api/gh/acme/${name}`)).status).toBe(404);
		expect(gh.calls).toHaveLength(3);
	});

	it('signed in: the person token reads (no shared cache), with their permission and the space that holds the repository', async () => {
		const name = uniq();
		const { cookie, userId } = await signIn('alice');
		await env.DB.prepare("insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key, created_by) values ('sp_rb', 'PVT_rb', 'acme', 'Organization', 7001, 'WEB', ?1)").bind(userId).run();
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values ('sp_rb', 'R_rb', ?1)").bind(`acme/${name}`).run();
		const gh = repoOnly(name, repoJson(name, { private: true, permissions: { admin: false, maintain: false, push: true, triage: true, pull: true } }));
		const b = (await (await call(`/api/gh/acme/${name}`, { cookie })).json()) as RepoBoard;
		expect(b.viewer).toEqual({ signedIn: true, login: 'alice', permission: 'write', space: { key: 'WEB' } });
		expect(b.repo.private).toBe(true);
		await call(`/api/gh/acme/${name}`, { cookie });
		expect(gh.calls).toHaveLength(6);
	});

	it('a repository with issues turned off says so, with no labels or milestones', async () => {
		const name = uniq();
		repoOnly(name, repoJson(name, { has_issues: false }));
		const b = (await (await call(`/api/gh/acme/${name}`)).json()) as RepoBoard;
		expect(b.repo.hasIssues).toBe(false);
		expect(b).toMatchObject({ labels: [], milestones: [] });
	});

	it('GitHub rate limits come through as 429 with a wait', async () => {
		const name = uniq();
		const limited = () => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 30) } });
		mockGitHub().on('GET', new RegExp(`^/repos/acme/${name}`), limited);
		expect((await call(`/api/gh/acme/${name}`)).status).toBe(429);
	});

	it('bad owner or repository names are refused before GitHub is asked', async () => {
		const gh = mockGitHub();
		for (const p of ['/api/gh/-acme/web', '/api/gh/acme/a%2Fb', '/api/gh/ac_me/web', `/api/gh/${'a'.repeat(40)}/web`, '/api/gh/-acme/web/issues?state=open&page=1']) expect((await call(p)).status, p).toBe(400);
		// `..` is resolved by the URL itself: it never names a repository.
		expect((await call('/api/gh/acme/..')).status).toBe(404);
		expect(gh.calls).toHaveLength(0);
	});

	it('one issue: GitHub rendered HTML and the first comments', async () => {
		const name = uniq();
		mockGitHub()
			.on('GET', `/repos/acme/${name}/issues/5`, { ...gi(5, { comments: 2 }), body_html: '<p>Hello</p>' })
			.on('GET', new RegExp(`^/repos/acme/${name}/issues/5/comments`), [
				{ id: 1, user: { login: 'bob' }, body_html: '<p>One</p>', created_at: '2026-12-03T00:00:00Z', html_url: 'https://github.com/c/1' }
			]);
		const res = await call(`/api/gh/acme/${name}/issues/5`);
		const d = (await res.json()) as RepoIssueDetail;
		expect(d).toMatchObject({ number: 5, bodyHTML: '<p>Hello</p>', isPullRequest: false, moreComments: true });
		expect(d.commentList.map((c) => c.bodyHTML)).toEqual(['<p>One</p>']);
	});
});

describe('repository boards: pages of issues', () => {
	it('a first page: issues without pull requests, newest update first, and the real total from GitHub search', async () => {
		const name = uniq();
		const gh = lists(name, [gi(1), gi(2, { assignees: [{ login: 'bob', avatar_url: null }] }), gi(3, { pull_request: {} })], [gi(4, { state: 'closed', state_reason: 'completed' })], { open: 18593, closed: 242374 });
		const open = await page(`/api/gh/acme/${name}/issues?state=open&page=1`);
		// Every match is on this page: the column totals are counted here, without another search.
		expect(open).toEqual({ issues: expect.any(Array), total: 18593, nextPage: null, capped: false, nextBefore: null, buckets: { todo: 1, inprogress: 1 } });
		expect(open.issues.map((i) => [i.number, repoColumn(i)])).toEqual([[1, 'todo'], [2, 'inprogress']]);
		const closed = await page(`/api/gh/acme/${name}/issues?state=closed&page=1`);
		expect(closed.total).toBe(242374);
		expect(closed.issues.map((i) => repoColumn(i))).toEqual(['done']);
		expect(closed.buckets).toEqual({ done: 1, notplanned: 0 });
		const paths = (gh.calls as RestCall[]).map((c) => c.path);
		expect(paths).toContain(`/repos/acme/${name}/issues?state=open&sort=updated&direction=desc&per_page=100&page=1`);
		const search = decodeURIComponent(paths.find((p) => p.startsWith('/search/issues') && p.includes('open'))!);
		expect(search).toContain(`q=repo:acme/${name} is:issue is:open&sort=updated&order=desc&per_page=1&page=1&advanced_search=true`);
	});

	it('a full page offers the next one; later pages read the list only (the total came with the first)', async () => {
		const name = uniq();
		const gh = lists(name, Array.from({ length: 100 }, (_, i) => gi(i + 1)), [], { open: 250 });
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).nextPage).toBe(2);
		const p3 = await page(`/api/gh/acme/${name}/issues?state=open&page=3`);
		expect(p3).toMatchObject({ total: null, nextPage: 4 });
		expect((gh.calls as RestCall[]).filter((c) => c.path.includes('page=3')).map((c) => c.path)).toEqual([expect.stringMatching(/^\/repos\/acme\/.*state=open.*&page=3$/)]);
		// The total, then the To do total (more than a page of issues); later pages ask neither.
		expect((gh.calls as RestCall[]).filter((c) => c.path.startsWith('/search'))).toHaveLength(2);
	});

	it("a column's Load more reads that column only, from where the loaded cards end", async () => {
		const name = uniq();
		const item = (n: number, updated_at: string, extra = {}) => gi(n, { updated_at, repository_url: `https://api.github.com/repos/acme/${name}`, ...extra });
		const gh = mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/labels`), [{ name: 'bug' }, { name: 'WIP' }])
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?`), () => Array.from({ length: 100 }, (_, i) => gi(200 - i, { updated_at: i === 99 ? '2026-11-20T00:00:00Z' : '2026-12-02T00:00:00Z', ...(i === 99 ? { pull_request: {} } : {}) })))
			.on('GET', /^\/search\/issues/, (c: unknown) => (decodeURIComponent((c as RestCall).path).includes('per_page=100') ? { total_count: 150, items: [item(5, '2026-11-02T00:00:00Z', { assignees: [{ login: 'ann' }] }), item(4, '2026-11-01T00:00:00Z', { assignees: [{ login: 'ann' }] })] } : { total_count: 755, items: [] }));
		// The first page says where the next cards start: the last entry's update time, pull requests included.
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).toMatchObject({ nextPage: 2, nextBefore: '2026-11-20T00:00:00Z' });
		const before = '&before=2026-11-20T00:00:00Z';
		const more = await page(`/api/gh/acme/${name}/issues?state=open&page=1&bucket=inprogress${before}`);
		expect(more).toMatchObject({ total: null, nextPage: null, buckets: null, nextBefore: '2026-11-01T00:00:00Z' });
		expect(more.issues.map((i) => [i.number, repoColumn(i)])).toEqual([[5, 'inprogress'], [4, 'inprogress']]);
		await page(`/api/gh/acme/${name}/issues?state=open&page=1&bucket=todo${before}`);
		await page(`/api/gh/acme/${name}/issues?state=closed&page=1&bucket=done${before}`);
		await page(`/api/gh/acme/${name}/issues?state=closed&page=1&bucket=notplanned${before}`);
		await page(`/api/gh/acme/${name}/issues?state=closed&page=1${before}`);
		const qs = (gh.calls as RestCall[]).filter((c) => c.path.includes('per_page=100&page=1&advanced')).map((c) => decodeURIComponent(c.path).replace(/^.*?q=|&sort.*$/g, ''));
		expect(qs).toEqual([
			`repo:acme/${name} is:issue is:open (assignee:* OR label:"WIP") updated:<=2026-11-20T00:00:00Z`,
			`repo:acme/${name} is:issue is:open no:assignee -label:"WIP" updated:<=2026-11-20T00:00:00Z`,
			`repo:acme/${name} is:issue is:closed -reason:"not planned" -reason:duplicate updated:<=2026-11-20T00:00:00Z`,
			`repo:acme/${name} is:issue is:closed (reason:"not planned" OR reason:duplicate) updated:<=2026-11-20T00:00:00Z`,
			`repo:acme/${name} is:issue is:closed updated:<=2026-11-20T00:00:00Z`
		]);
	});

	it("a column's pages end with the last match, always move on, keep the filters, and refuse a column of the other list", async () => {
		const name = uniq();
		const same = '2026-11-01T00:00:00Z';
		let total = 2;
		const gh = mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/labels`), [])
			.on('GET', /^\/search\/issues/, () => ({ total_count: total, items: [gi(2, { updated_at: same, assignees: [{ login: 'ann' }], repository_url: `https://api.github.com/repos/acme/${name}` }), gi(1, { updated_at: same, assignees: [{ login: 'ann' }], repository_url: `https://api.github.com/repos/acme/${name}` })] }));
		const url = `/api/gh/acme/${name}/issues?state=open&page=1&bucket=inprogress&labels=${encodeURIComponent('["bug"]')}&before=${same}`;
		expect((await page(url)).nextBefore).toBeNull();
		expect(decodeURIComponent((gh.calls.at(-1) as RestCall).path)).toContain(`is:open label:"bug" assignee:* updated:<=${same}&`);
		// A whole page changed in the same second: step past it rather than reading it again for ever.
		total = 300;
		expect((await page(`${url}&q=crash`)).nextBefore).toBe('2026-10-31T23:59:59Z');
		for (const q of ['state=open&bucket=done', 'state=closed&bucket=todo', 'state=open&bucket=nope']) expect((await call(`/api/gh/acme/${name}/issues?${q}&page=1&before=${same}`)).status, q).toBe(400);
		expect((await call(`/api/gh/acme/${name}/issues?state=open&page=1&bucket=todo&before=${encodeURIComponent('x repo:evil/x')}`)).status).toBe(400);
		expect((await call(`/api/gh/acme/${name}/issues?state=open&page=1&bucket=todo`)).status).toBe(400);
	});

	it('a busy GitHub search leaves the total out instead of failing the page', async () => {
		const name = uniq();
		mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?`), [gi(1)])
			.on('GET', /^\/search\/issues/, () => new Response('{"message":"You have exceeded a secondary rate limit"}', { status: 403, headers: { 'retry-after': '60' } }));
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).toMatchObject({ total: null, buckets: null, issues: [expect.objectContaining({ number: 1 })] });
	});

	it('filters are a GitHub advanced search: issues only, values OR\'ed, the total in the same answer', async () => {
		const name = uniq();
		const gh = mockGitHub().on('GET', /^\/search\/issues/, { total_count: 42, items: [gi(7, { repository_url: `https://api.github.com/repos/acme/${name}` })] });
		const list = (v: string[]) => encodeURIComponent(JSON.stringify(v));
		const p = await page(`/api/gh/acme/${name}/issues?state=open&page=1&labels=${list(['good first issue', 'a,b'])}&assignees=${list(['-', 'ann'])}&milestones=${list(['v1.2'])}&authors=${list(['bob'])}`);
		expect(p).toMatchObject({ total: 42, nextPage: null, issues: [expect.objectContaining({ number: 7 })], buckets: { todo: 1, inprogress: 0 } });
		expect(gh.calls).toHaveLength(1);
		expect(decodeURIComponent((gh.calls[0] as RestCall).path)).toContain(
			`q=repo:acme/${name} is:issue is:open (no:assignee OR assignee:ann) (label:"good first issue" OR label:"a,b") milestone:"v1.2" author:bob&sort=updated&order=desc&per_page=100&page=1&advanced_search=true`
		);
	});

	it('search text goes to GitHub search: results and total in one answer, only this repository, at most 1,000', async () => {
		const name = uniq();
		const item = (n: number, repoName = name, extra = {}) => gi(n, { repository_url: `https://api.github.com/repos/acme/${repoName}`, ...extra });
		const gh = mockGitHub().on('GET', /^\/search\/issues/, {
			total_count: 4321,
			items: [...Array.from({ length: 98 }, (_, i) => item(i + 1)), item(500, 'other'), item(501, name, { pull_request: {} })]
		});
		const p1 = await page(`/api/gh/acme/${name}/issues?state=open&page=1&q=${encodeURIComponent('crash on start repo:evil/x')}`);
		expect(p1).toMatchObject({ total: 4321, nextPage: 2, capped: false });
		expect(p1.issues).toHaveLength(98);
		expect(decodeURIComponent((gh.calls[0] as RestCall).path)).toContain(`q=repo:acme/${name} is:issue is:open crash on start&sort=updated&order=desc&per_page=100&page=1&advanced_search=true`);
		// Page 10 is the last one GitHub's search gives.
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=10&q=crash`)).toMatchObject({ nextPage: null, capped: true });
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=11&q=crash`)).toEqual({ issues: [], total: null, nextPage: null, capped: true, nextBefore: null, buckets: null });
		// The first page's search, its To do total (after the repository's labels), and page 10.
		expect((gh.calls as RestCall[]).filter((c) => c.path.startsWith('/search'))).toHaveLength(3);
	});

	it('column totals with more than a page: To do is open, nobody assigned, no progress label; Done leaves out not planned', async () => {
		const name = uniq();
		const search = (c: unknown) => {
			const q = decodeURIComponent((c as RestCall).path);
			const n = q.includes('no:assignee') ? 1698 : q.includes('reason:') ? 56136 : q.includes('is:open') ? 18602 : 242377;
			return { total_count: n, items: [] };
		};
		const gh = mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/labels`), [{ name: 'bug' }, { name: 'Status: In Progress' }, { name: 'wip' }])
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?`), () => Array.from({ length: 100 }, (_, i) => gi(i + 1)))
			.on('GET', /^\/search\/issues/, search);
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).buckets).toEqual({ todo: 1698, inprogress: 16904 });
		expect((await page(`/api/gh/acme/${name}/issues?state=closed&page=1`)).buckets).toEqual({ done: 186241, notplanned: 56136 });
		const qs = (gh.calls as RestCall[]).filter((c) => c.path.startsWith('/search')).map((c) => decodeURIComponent(c.path).replace(/^.*?q=|&sort.*$/g, ''));
		expect(qs).toContain(`repo:acme/${name} is:issue is:open no:assignee -label:"Status: In Progress" -label:"wip"`);
		expect(qs).toContain(`repo:acme/${name} is:issue is:closed (reason:"not planned" OR reason:duplicate)`);
		// The labels are read once, for the open list only.
		expect((gh.calls as RestCall[]).filter((c) => c.path.includes('/labels'))).toHaveLength(1);
	});

	it('column totals follow the filters; a busy search leaves them out but keeps the total', async () => {
		const name = uniq();
		const item = (n: number) => gi(n, { repository_url: `https://api.github.com/repos/acme/${name}` });
		let busy = false;
		const gh = mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/labels`), [])
			.on('GET', /^\/search\/issues/, (c: unknown) => {
				const q = decodeURIComponent((c as RestCall).path);
				if (q.includes('no:assignee') && busy) return new Response('{"message":"You have exceeded a secondary rate limit"}', { status: 403, headers: { 'retry-after': '60' } });
				return { total_count: q.includes('no:assignee') ? 40 : 300, items: Array.from({ length: 100 }, (_, i) => item(i + 1)) };
			});
		const list = encodeURIComponent(JSON.stringify(['bug']));
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=1&labels=${list}`)).toMatchObject({ total: 300, buckets: { todo: 40, inprogress: 260 } });
		expect(decodeURIComponent((gh.calls.at(-1) as RestCall).path)).toContain(`is:open label:"bug" no:assignee&`);
		busy = true;
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=1&labels=${list}&q=crash`)).toMatchObject({ total: 300, buckets: null });
	});

	it('#12 reads that issue in the list of its state; a pull request or a missing number is nothing', async () => {
		const name = uniq();
		mockGitHub()
			.on('GET', `/repos/acme/${name}/issues/12`, gi(12, { state: 'closed', state_reason: 'completed' }))
			.on('GET', `/repos/acme/${name}/issues/13`, gi(13, { pull_request: {} }))
			.on('GET', `/repos/acme/${name}/issues/14`, () => new Response('{"message":"Not Found"}', { status: 404 }));
		expect(await page(`/api/gh/acme/${name}/issues?state=closed&page=1&q=%2312`)).toMatchObject({ total: 1, issues: [expect.objectContaining({ number: 12 })] });
		expect(await page(`/api/gh/acme/${name}/issues?state=open&page=1&q=12`)).toMatchObject({ total: 0, issues: [] });
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1&q=13`)).issues).toEqual([]);
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1&q=%2314`)).issues).toEqual([]);
	});

	it('a search GitHub refuses (422) is a 400 with a plain message; bad queries never reach GitHub', async () => {
		const name = uniq();
		const gh = mockGitHub().on('GET', /^\/search\/issues/, () => new Response('{"message":"Validation Failed"}', { status: 422 }));
		const res = await call(`/api/gh/acme/${name}/issues?state=open&page=1&q=foo`);
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/did not accept this search/);
		for (const q of ['state=shut&page=1', 'state=open&page=0', 'state=open', `state=open&page=1&q=${'x'.repeat(201)}`, `state=open&page=1&assignees=${encodeURIComponent('["bad_name"]')}`, 'state=open&page=1&labels=[]'])
			expect((await call(`/api/gh/acme/${name}/issues?${q}`)).status, q).toBe(400);
		expect(gh.calls).toHaveLength(1);
	});

	it('signed out, pages are cached; signed in, each read uses the person token', async () => {
		const name = uniq();
		const gh = lists(name, [gi(1)], [], { open: 1 });
		await page(`/api/gh/acme/${name}/issues?state=open&page=1`);
		await page(`/api/gh/acme/${name}/issues?state=open&page=1`);
		expect(gh.calls).toHaveLength(2);
		const { cookie } = await signIn('hal');
		await page(`/api/gh/acme/${name}/issues?state=open&page=1`, cookie);
		expect(gh.calls).toHaveLength(4);
	});

	it('search text keeps its own qualifiers but never reaches another repository', () => {
		expect(searchText('crash  author:ann repo:evil/x -org:foo user:bar')).toBe('crash author:ann');
		expect(searchQuery('acme', 'web', { state: 'closed', page: 1, labels: ['say "hi"'], assignees: ['ann'], milestones: ['-'], q: 'x' })).toBe(
			'repo:acme/web is:issue is:closed assignee:ann label:"say hi" no:milestone x'
		);
	});
});

describe('repository boards: changes', () => {
	it('changes need a session and the X-Boardapp header', async () => {
		const gh = mockGitHub();
		expect((await call('/api/gh/acme/web/issues/1', { method: 'PATCH', body: json({ state: 'closed' }) })).status).toBe(401);
		const { cookie } = await signIn('carol');
		expect((await call('/api/gh/acme/web/issues/1', { method: 'PATCH', cookie, csrf: false, body: json({ state: 'closed' }) })).status).toBe(403);
		expect(gh.calls).toHaveLength(0);
	});

	it('moving a card: one PATCH with the person token; closing says completed', async () => {
		const { cookie } = await signIn('dave');
		const gh = mockGitHub().on('PATCH', '/repos/acme/web/issues/3', gi(3, { state: 'closed', state_reason: 'completed' }));
		const res = await call('/api/gh/acme/web/issues/3', { method: 'PATCH', cookie, body: json({ state: 'closed', stateReason: 'completed' }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as RepoIssue).state).toBe('CLOSED');
		expect((gh.calls[0] as RestCall).body).toEqual({ state: 'closed', state_reason: 'completed' });
	});

	it('an empty change is refused; GitHub refusing (no write access) passes through as 403', async () => {
		const { cookie } = await signIn('erin');
		expect((await call('/api/gh/acme/web/issues/3', { method: 'PATCH', cookie, body: json({}) })).status).toBe(400);
		mockGitHub().on('PATCH', '/repos/acme/web/issues/3', new Response('{"message":"Must have admin rights to Repository."}', { status: 403 }));
		expect((await call('/api/gh/acme/web/issues/3', { method: 'PATCH', cookie, body: json({ assignees: ['erin'] }) })).status).toBe(403);
	});

	it('opening an issue and commenting', async () => {
		const { cookie } = await signIn('fay');
		const gh = mockGitHub()
			.on('POST', '/repos/acme/web/issues', gi(9, { title: 'New one' }))
			.on('POST', '/repos/acme/web/issues/9/comments', { id: 77, user: { login: 'fay' }, body_html: '<p>Hi</p>', created_at: '2026-12-11T00:00:00Z', html_url: 'https://github.com/c/77' });
		const created = await call('/api/gh/acme/web/issues', { method: 'POST', cookie, body: json({ title: 'New one', body: 'Details' }) });
		expect(((await created.json()) as RepoIssue).title).toBe('New one');
		const cm = await call('/api/gh/acme/web/issues/9/comments', { method: 'POST', cookie, body: json({ body: 'Hi' }) });
		expect(await cm.json()).toMatchObject({ id: 77, bodyHTML: '<p>Hi</p>' });
		expect((gh.calls[0] as RestCall).body).toEqual({ title: 'New one', body: 'Details' });
	});

	it('a change clears the signed-out cache here, so visitors see it at once', async () => {
		const name = uniq();
		let title = 'Before';
		const gh = mockGitHub()
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=open`), () => [gi(1, { title })])
			.on('GET', /^\/search\/issues/, { total_count: 1, items: [] })
			.on('PATCH', `/repos/acme/${name}/issues/1`, () => ((title = 'After'), gi(1, { title })));
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).issues[0]!.title).toBe('Before');
		const { cookie } = await signIn('gus');
		await call(`/api/gh/acme/${name}/issues/1`, { method: 'PATCH', cookie, body: json({ assignees: ['gus'] }) });
		expect((await page(`/api/gh/acme/${name}/issues?state=open&page=1`)).issues[0]!.title).toBe('After');
		expect(gh.calls.length).toBeGreaterThan(3);
	});
});

describe('repository boards: columns and moves (shared)', () => {
	const base: RepoIssue = {
		number: 1,
		title: 'T',
		state: 'OPEN',
		stateReason: null,
		assignees: [],
		labels: [],
		milestone: null,
		comments: 0,
		author: null,
		createdAt: '',
		updatedAt: '',
		closedAt: null,
		url: ''
	};
	const prog = { name: 'In Progress', color: 'fbca04' };

	it('columns: closed is done; assigned or a progress label is in progress; else to do', () => {
		expect(repoColumn(base)).toBe('todo');
		expect(repoColumn({ ...base, assignees: [{ login: 'a' }] })).toBe('inprogress');
		for (const name of ['in progress', 'In-Progress', 'doing', 'WIP', 'status: in progress', 'in review']) expect(repoColumn({ ...base, labels: [{ name, color: '' }] }), name).toBe('inprogress');
		expect(repoColumn({ ...base, labels: [{ name: 'progressive web app', color: '' }] })).toBe('todo');
		expect(repoColumn({ ...base, state: 'CLOSED', assignees: [{ login: 'a' }] })).toBe('done');
	});

	it('moves: to in progress assigns me; to to do unassigns and drops progress labels; to done closes; from done reopens', () => {
		expect(repoMove(base, 'inprogress', 'me')).toEqual({ assignees: ['me'] });
		expect(repoMove(base, 'todo', 'me')).toBeNull();
		expect(repoMove({ ...base, assignees: [{ login: 'a' }], labels: [prog, { name: 'bug', color: '' }] }, 'todo', 'me')).toEqual({ assignees: [], labels: ['bug'] });
		expect(repoMove(base, 'done', 'me')).toEqual({ state: 'closed', stateReason: 'completed' });
		expect(repoMove({ ...base, state: 'CLOSED', assignees: [{ login: 'a' }] }, 'inprogress', 'me')).toEqual({ state: 'open' });
		expect(repoMove({ ...base, state: 'CLOSED', assignees: [{ login: 'a' }] }, 'todo', 'me')).toEqual({ state: 'open', assignees: [] });
	});

	it('applying a move shows the issue in its new column', () => {
		for (const to of ['todo', 'inprogress', 'done'] as const)
			for (const from of [base, { ...base, assignees: [{ login: 'a' }] }, { ...base, state: 'CLOSED' as const }]) {
				const w = repoMove(from, to, 'me');
				expect(repoColumn(w ? applyRepoWrite(from, w, { login: 'me' }) : from)).toBe(to);
			}
	});
});
