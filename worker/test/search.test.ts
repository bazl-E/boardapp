import { afterEach, describe, expect, it, vi } from 'vitest';
import { looksLikeQuery, parseSearch } from '../src/handlers/live';
import { config, issue, PID, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type GqlCall } from './helpers';
import { env } from 'cloudflare:test';

afterEach(() => vi.unstubAllGlobals());

/** A search hit: the issue plus its Project item with named field values (SearchValuesF). */
function hit(n: number, status: { id: string; name: string } | null, assignee?: string) {
	const base = issue(n);
	const nodes: unknown[] = [];
	if (status) nodes.push({ __typename: 'ProjectV2ItemFieldSingleSelectValue', optionId: status.id, name: status.name, field: { id: 'F_status', name: 'Status' } });
	return {
		__typename: 'Issue',
		...base,
		assignees: { nodes: assignee ? [{ id: 'U', login: assignee, name: null, avatarUrl: null }] : [] },
		projectItems: { nodes: [{ id: `PVTI_${n}`, project: { id: '' }, fieldValues: { nodes } }] }
	};
}

describe('search with the query language', () => {
	it('plain words are searched as text', () => {
		expect(looksLikeQuery('login page crash')).toBe(false);
		expect(looksLikeQuery('status = Done')).toBe(true);
		expect(looksLikeQuery('text ~ login')).toBe(true);
	});

	it('lower-case keywords are query syntax when they parse, plain words otherwise (found on real GitHub)', () => {
		expect('ast' in parseSearch('type in (Bug, Task)')).toBe(true);
		expect('ast' in parseSearch('priority in (High, Medium)')).toBe(true);
		expect('ast' in parseSearch('sprint in openSprints()')).toBe(true);
		expect('ast' in parseSearch('issue in updatedBy("alice")')).toBe(true);
		expect('ast' in parseSearch('status changed')).toBe(true);
		expect(parseSearch('crash in login page')).toEqual({ text: 'crash in login page' });
		expect(parseSearch('this is broken')).toEqual({ text: 'this is broken' });
		expect(() => parseSearch('status = ')).toThrow();
	});

	it('sprint in openSprints() reads sprint states from the hits\' Projects', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const row = await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>();
		const pid = row!.project_node_id;
		const iterations = [
			{ id: 'it_1', title: 'Sprint 1', startDate: '2026-11-23', duration: 14 },
			{ id: 'it_2', title: 'Sprint 2', startDate: '2026-12-07', duration: 14 }
		];
		const withSprint = (n: number, it: (typeof iterations)[number]) => {
			const h = hit(n, null);
			return {
				...h,
				projectItems: {
					nodes: h.projectItems.nodes.map((x) => ({
						...x,
						project: { id: pid },
						fieldValues: { nodes: [{ __typename: 'ProjectV2ItemFieldIterationValue', iterationId: it.id, title: it.title, field: { id: 'F_sprint', name: 'Sprint' } }] }
					}))
				}
			};
		};
		const cfg = config({ sprints: { it_1: { state: 'closed', goal: null, completedAt: '2026-12-06T10:00:00Z' }, it_2: { state: 'active', goal: null, completedAt: null } } });
		const search = async (q: string) => {
			const gh = mockGitHub()
				.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
				.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: 'acme/web' })) }))
				.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [withSprint(1, iterations[0]!), withSprint(2, iterations[1]!)] } })
				.graphql('SearchSprints', { nodes: [{ ...project({ config: cfg, iterations }), id: pid }] });
			const res = await call(`/api/search?q=${encodeURIComponent(q)}`, { cookie });
			expect(res.status).toBe(200);
			const keys = ((await res.json()) as { results: { item: { key: string } }[] }).results.map((r) => r.item.key);
			const calls = gh.gqlCalls('SearchSprints').length;
			vi.unstubAllGlobals();
			return { keys, calls };
		};
		expect(await search('sprint in openSprints()')).toEqual({ keys: ['APP-2'], calls: 1 });
		expect(await search('sprint in closedSprints()')).toEqual({ keys: ['APP-1'], calls: 1 });
		// Names still match with sprint states loaded, and a query without sprint functions reads no Projects.
		expect(await search('sprint in openSprints() OR sprint = "Sprint 1"')).toEqual({ keys: ['APP-1', 'APP-2'], calls: 1 });
		expect(await search('sprint = "Sprint 1"')).toEqual({ keys: ['APP-1'], calls: 0 });
	});

	it('pushes assignee to GitHub search and filters status by name after fetching', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const row = await (await import('cloudflare:test')).env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>();
		const pid = row!.project_node_id;
		const fix = (h: ReturnType<typeof hit>) => ({ ...h, projectItems: { nodes: h.projectItems.nodes.map((x) => ({ ...x, project: { id: pid } })) } });
		const gh = mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
			.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: 'acme/web' })) }))
			.graphql('Search', {
			search: {
				pageInfo: { hasNextPage: false, endCursor: null },
				nodes: [fix(hit(1, { id: 'st_prog', name: 'In Progress' }, 'alice')), fix(hit(2, { id: 'st_todo', name: 'To Do' }, 'alice'))]
			}
		});
		const res = await call(`/api/search?q=${encodeURIComponent('assignee = currentUser() AND status = "In Progress"')}`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { results: { item: { key: string; statusId: string } }[] };
		expect(d.results.map((r) => r.item.key)).toEqual(['APP-1']);
		expect(d.results[0]!.item.statusId).toBe('st_prog'); // ids, not names, go back to the app
		const q = gh.gqlCalls('Search')[0]!.variables.q as string;
		expect(q).toContain('assignee:@me');
		expect(q).toContain('repo:acme/web');
		expect(q).not.toContain('In Progress');
		expect(PID).toBeTruthy();
	});

	it('resolved, watcher = currentUser(), description ~ and comment ~ work on GitHub rows', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const row = await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>();
		const pid = row!.project_node_id;
		const fix = (h: ReturnType<typeof hit>, extra: Record<string, unknown>) => ({ ...h, ...extra, projectItems: { nodes: h.projectItems.nodes.map((x) => ({ ...x, project: { id: pid } })) } });
		const nodes = [
			fix(hit(1, null), { body: 'The login page is slow', comments: { nodes: [{ body: 'seen on Safari' }] }, closedAt: null }),
			fix(hit(2, null), { state: 'CLOSED', body: 'Other', comments: { nodes: [] }, closedAt: '2026-12-02T10:00:00Z' })
		];
		await env.DB.prepare('insert or ignore into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(userId, sid, 'I_1').run();
		const search = async (q: string) => {
			mockGitHub()
				.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
				.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: 'acme/web' })) }))
				.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } });
			const res = await call(`/api/search?q=${encodeURIComponent(q)}`, { cookie });
			expect(res.status).toBe(200);
			vi.unstubAllGlobals();
			return (await res.json()) as { results: { item: { key: string; watching?: boolean; closedAt?: string | null } }[] };
		};
		const all = await search('watcher = currentUser() OR description ~ Other');
		expect(all.results.map((r) => [r.item.key, r.item.watching, r.item.closedAt])).toEqual([
			['APP-1', true, null],
			['APP-2', false, '2026-12-02T10:00:00Z']
		]);
		expect((await search('watcher = currentUser() OR status = Nope')).results.map((r) => r.item.key)).toEqual(['APP-1']);
		expect((await search('comment ~ Safari OR status = Nope')).results.map((r) => r.item.key)).toEqual(['APP-1']);
		expect((await search('description ~ login OR status = Nope')).results.map((r) => r.item.key)).toEqual(['APP-1']);
		expect((await search('resolved >= "2026-12-01" OR status = Nope')).results.map((r) => r.item.key)).toEqual(['APP-2']);
	});

	it('a broken query is a 400 with the error position', async () => {
		const { cookie, userId } = await signIn();
		await seedSpace(userId);
		mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
			.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: 'acme/web' })) }));
		const res = await call(`/api/search?q=${encodeURIComponent('status = ')}`, { cookie });
		expect(res.status).toBe(400);
		const d = (await res.json()) as { error: { code: string; details: { start: number; end: number } } };
		expect(d.error.code).toBe('invalid_query');
		expect(d.error.details.start).toBeGreaterThanOrEqual(7);
	});

	it('REV-03: only repos of spaces the caller can read, and only repos the caller can read, go into the query', async () => {
		const { cookie, userId } = await signIn();
		const mine = await seedSpace(userId);
		const other = await signIn('mallory');
		const theirs = await seedSpace(other.userId);
		// Their space links a private repo; my space also links a repo I lost access to.
		await env.DB.prepare("update space_repos set repo_node_id = 'R_9', repo_full_name = 'other/secret' where space_id = ?1").bind(theirs).run();
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_gone', 'acme/gone')").bind(mine).run();
		const theirPid = (await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(theirs).first<{ project_node_id: string }>())!.project_node_id;
		const gh = mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => (id === theirPid ? null : { id })) }))
			.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => (id === 'R_1' ? { id, nameWithOwner: 'acme/web' } : null)) }))
			.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } });
		const res = await call(`/api/search?q=login`, { cookie });
		expect(res.status).toBe(200);
		const q = gh.gqlCalls('Search')[0]!.variables.q as string;
		expect(q).toContain('repo:acme/web');
		expect(q).not.toContain('other/secret');
		expect(q).not.toContain('acme/gone');
		expect((gh.gqlCalls('ReposById')[0]!.variables.ids as string[]).sort()).toEqual(['R_1', 'R_gone']);
	});

	it('REV-03: more than 20 repos are searched group by group through the cursor', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		for (let i = 0; i < 25; i++)
			await env.DB.prepare('insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, ?3)').bind(sid, `R_x${i}`, `acme/r${String(i).padStart(2, '0')}`).run();
		const names = new Map<string, string>([['R_1', 'acme/web']]);
		for (let i = 0; i < 25; i++) names.set(`R_x${i}`, `acme/r${String(i).padStart(2, '0')}`);
		const gh = mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
			.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: names.get(id) })) }))
			.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } });
		const first = (await (await call(`/api/search?q=login&spaces=${sid}`, { cookie })).json()) as { cursor: string | null };
		expect(first.cursor).toBe('1:');
		const q1 = gh.gqlCalls('Search')[0]!.variables.q as string;
		expect(q1.match(/repo:/g)).toHaveLength(20);
		const second = (await (await call(`/api/search?q=login&spaces=${sid}&cursor=${encodeURIComponent(first.cursor!)}`, { cookie })).json()) as { cursor: string | null };
		expect(second.cursor).toBeNull();
		const q2 = gh.gqlCalls('Search')[1]!.variables.q as string;
		expect(q2.match(/repo:/g)).toHaveLength(6);
		expect(q2).toContain('repo:acme/web');
	});

	it('REV-04: GET /spaces/:sid/changes returns issue ids updated since a time in one GitHub call', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql(
			'Changes',
			{ project: { id: 'P', updatedAt: '2026-12-09T07:00:00Z' }, search: { issueCount: 1, nodes: [{ __typename: 'Issue', id: 'I_7' }] } },
			{ project: { id: 'P', updatedAt: '2026-12-09T09:00:00Z' }, search: { issueCount: 0, nodes: [] } },
			{ project: null, search: null }
		);
		const since = '2026-12-09T08:00:00.123Z';
		const a = (await (await call(`/api/spaces/${sid}/changes?since=${since}`, { cookie })).json()) as { ids: string[]; full: boolean; now: string };
		expect(a).toMatchObject({ ids: ['I_7'], full: false });
		expect(Date.parse(a.now)).toBeLessThan(Date.now());
		const q = gh.gqlCalls('Changes')[0]!.variables.q as string;
		expect(q).toBe('is:issue updated:>=2026-12-09T08:00:00Z repo:acme/web');
		// A Project change after `since` (a field edit) asks for a full refetch.
		const b = (await (await call(`/api/spaces/${sid}/changes?since=${since}`, { cookie })).json()) as { full: boolean };
		expect(b.full).toBe(true);
		// Lost access: 404.
		expect((await call(`/api/spaces/${sid}/changes?since=${since}`, { cookie })).status).toBe(404);
		expect(gh.gqlCalls('Changes')).toHaveLength(3);
	});
});
