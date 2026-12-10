import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyRepoWrite, repoColumn, repoMove, type RepoBoard, type RepoIssue, type RepoIssueDetail } from '@boardapp/shared/repoBoard';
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

function board(name: string, open: unknown[], closed: unknown[] = [], repo = repoJson(name)) {
	return mockGitHub()
		.on('GET', `/repos/acme/${name}`, repo)
		.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=open`), open)
		.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=closed`), closed);
}

describe('repository boards: reading', () => {
	it('signed out: a public repository as a board, read with the app credentials, without pull requests', async () => {
		const name = uniq();
		const gh = board(name, [gi(1), gi(2, { assignees: [{ login: 'bob', avatar_url: null }] }), gi(3, { pull_request: {} })], [gi(4, { state: 'closed', state_reason: 'completed' })]);
		const res = await call(`/api/gh/acme/${name}`);
		expect(res.status).toBe(200);
		const b = (await res.json()) as RepoBoard;
		expect(b.repo).toMatchObject({ fullName: `acme/${name}`, description: 'The web app', private: false, hasIssues: true });
		expect(b.issues.map((i) => i.number).sort()).toEqual([1, 2, 4]);
		expect(b.issues.map((i) => repoColumn(i))).toEqual(['todo', 'inprogress', 'done']);
		expect(b.viewer).toEqual({ signedIn: false, login: null, permission: 'none', space: null });
		expect(b.truncated).toBe(false);
		// The repository, then its closed issues and both pages of open ones at once.
		const paths = (gh.calls as RestCall[]).map((c) => c.path);
		expect(paths[0]).toBe(`/repos/acme/${name}`);
		expect(paths.slice(1).map((p) => /state=(\w+)(?:.*[?&]page=(\d))?/.exec(p)!.slice(1).join(':')).sort()).toEqual(['closed:', 'open:1', 'open:2']);
	});

	it('signed out: the answer is cached, so a second visitor costs GitHub nothing', async () => {
		const name = uniq();
		const gh = board(name, [gi(1)]);
		await call(`/api/gh/acme/${name}`);
		const again = await call(`/api/gh/acme/${name}`);
		expect(again.status).toBe(200);
		expect(gh.calls).toHaveLength(4);
	});

	it('signed out: a private or missing repository is a 404 that says to sign in, and is remembered briefly', async () => {
		const name = uniq();
		const gh = mockGitHub().on('GET', `/repos/acme/${name}`, new Response('{"message":"Not Found"}', { status: 404 }));
		const res = await call(`/api/gh/acme/${name}`);
		expect(res.status).toBe(404);
		expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/private\. Sign in with GitHub/);
		expect((await call(`/api/gh/acme/${name}`)).status).toBe(404);
		expect(gh.calls).toHaveLength(1);
	});

	it('signed in: the person token reads (no shared cache), with their permission and the space that holds the repository', async () => {
		const name = uniq();
		const { cookie, userId } = await signIn('alice');
		await env.DB.prepare("insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key, created_by) values ('sp_rb', 'PVT_rb', 'acme', 'Organization', 7001, 'WEB', ?1)").bind(userId).run();
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values ('sp_rb', 'R_rb', ?1)").bind(`acme/${name}`).run();
		const gh = board(name, [gi(1)], [], repoJson(name, { private: true, permissions: { admin: false, maintain: false, push: true, triage: true, pull: true } }));
		const res = await call(`/api/gh/acme/${name}`, { cookie });
		const b = (await res.json()) as RepoBoard;
		expect(b.viewer).toEqual({ signedIn: true, login: 'alice', permission: 'write', space: { key: 'WEB' } });
		expect(b.repo.private).toBe(true);
		await call(`/api/gh/acme/${name}`, { cookie });
		expect(gh.calls).toHaveLength(8);
	});

	it('a repository with issues turned off has no issues and asks GitHub once', async () => {
		const name = uniq();
		const gh = mockGitHub().on('GET', `/repos/acme/${name}`, repoJson(name, { has_issues: false }));
		const b = (await (await call(`/api/gh/acme/${name}`)).json()) as RepoBoard;
		expect(b.repo.hasIssues).toBe(false);
		expect(b.issues).toEqual([]);
		expect(gh.calls).toHaveLength(1);
	});

	it('reads at most two pages of open issues and says when there are more', async () => {
		const name = uniq();
		let page = 0;
		const gh = mockGitHub()
			.on('GET', `/repos/acme/${name}`, repoJson(name))
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=open`), () => Array.from({ length: 100 }, (_, i) => gi(++page * 1000 + i)))
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=closed`), []);
		const b = (await (await call(`/api/gh/acme/${name}`)).json()) as RepoBoard;
		expect(b.issues).toHaveLength(200);
		expect(b.truncated).toBe(true);
		expect(gh.calls.filter((c) => (c as RestCall).path.includes('state=open'))).toHaveLength(2);
	});

	it('GitHub rate limits come through as 429 with a wait', async () => {
		const name = uniq();
		mockGitHub().on('GET', `/repos/acme/${name}`, new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 30) } }));
		const res = await call(`/api/gh/acme/${name}`);
		expect(res.status).toBe(429);
	});

	it('bad owner or repository names are refused before GitHub is asked', async () => {
		const gh = mockGitHub();
		for (const p of ['/api/gh/-acme/web', '/api/gh/acme/a%2Fb', '/api/gh/ac_me/web', `/api/gh/${'a'.repeat(40)}/web`]) expect((await call(p)).status, p).toBe(400);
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
			.on('GET', `/repos/acme/${name}`, repoJson(name))
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=open`), () => [gi(1, { title })])
			.on('GET', new RegExp(`^/repos/acme/${name}/issues\\?.*state=closed`), [])
			.on('PATCH', `/repos/acme/${name}/issues/1`, () => ((title = 'After'), gi(1, { title })));
		expect(((await (await call(`/api/gh/acme/${name}`)).json()) as RepoBoard).issues[0]!.title).toBe('Before');
		const { cookie } = await signIn('gus');
		await call(`/api/gh/acme/${name}/issues/1`, { method: 'PATCH', cookie, body: json({ assignees: ['gus'] }) });
		expect(((await (await call(`/api/gh/acme/${name}`)).json()) as RepoBoard).issues[0]!.title).toBe('After');
		expect(gh.calls.length).toBeGreaterThan(4);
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
