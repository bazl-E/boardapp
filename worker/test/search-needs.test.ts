import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { linkTypesOf, SEARCH_VERSION_REPOS } from '../src/handlers/live';
import { issue, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

/** GET /search reads item history, links and milestones only when the query names updatedBy(), linkType or a version function. */

async function setup() {
	const { cookie, userId } = await signIn();
	const sid = await seedSpace(userId);
	const pid = (await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>())!.project_node_id;
	return { cookie, sid, pid };
}

function hit(pid: string, n: number, extra: Record<string, unknown> = {}) {
	const base = issue(n);
	return {
		__typename: 'Issue',
		...base,
		body: '',
		comments: { nodes: [] },
		author: { login: 'alex', avatarUrl: null },
		createdAt: '2026-11-01T00:00:00Z',
		...extra,
		projectItems: { nodes: [{ id: `PVTI_${n}`, project: { id: pid }, fieldValues: { nodes: [] } }] }
	};
}

function mock(nodes: unknown[]) {
	return mockGitHub()
		.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
		.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: 'acme/web' })) }))
		.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } });
}

async function keys(cookie: string, q: string) {
	const res = await call(`/api/search?q=${encodeURIComponent(q)}`, { cookie });
	expect(res.status).toBe(200);
	const d = (await res.json()) as { results: { item: { key: string } }[]; partial: boolean };
	return { keys: d.results.map((r) => r.item.key), partial: d.partial };
}

describe('search: data for updatedBy(), version functions and linkType', () => {
	it('queries without these pieces make no extra GitHub calls', async () => {
		const { cookie, pid } = await setup();
		const gh = mock([hit(pid, 1), hit(pid, 2)]).install();
		await keys(cookie, 'status = Done OR assignee = alex');
		expect(gh.ops()).toEqual(['Projects', 'ReposById', 'Search']);
	});

	it('updatedBy() reads the hits history in one call and matches creators and changers', async () => {
		const { cookie, pid } = await setup();
		const gh = mock([hit(pid, 1), hit(pid, 2, { author: { login: 'sam', avatarUrl: null } }), hit(pid, 3, { author: { login: 'sam', avatarUrl: null } })])
			.graphql('SearchHistory', {
				nodes: [
					{ id: 'I_1', timelineItems: { nodes: [] } },
					{ id: 'I_2', timelineItems: { nodes: [{ __typename: 'LabeledEvent', createdAt: '2026-12-05T00:00:00Z', actor: { login: 'riya' }, label: { name: 'bug' } }] } },
					{ id: 'I_3', timelineItems: { nodes: [{ __typename: 'LabeledEvent', createdAt: '2026-10-05T00:00:00Z', actor: { login: 'riya' }, label: { name: 'bug' } }] } }
				]
			})
			.install();
		expect((await keys(cookie, 'key IN updatedBy(alex)')).keys).toEqual(['APP-1']);
		expect((await keys(cookie, 'key IN updatedBy(riya, "2026-12-01")')).keys).toEqual(['APP-2']);
		expect(gh.gqlCalls('SearchHistory')).toHaveLength(2);
		expect((gh.gqlCalls('SearchHistory')[0]!.variables.ids as string[]).sort()).toEqual(['I_1', 'I_2', 'I_3']);
		expect(gh.ops().filter((o) => o === 'SearchLinks' || o.startsWith('GET '))).toEqual([]);
	});

	it('version functions read each repo milestones once and match by release state', async () => {
		const { cookie, pid } = await setup();
		const gh = mock([hit(pid, 1, { milestone: { title: 'v1' } }), hit(pid, 2, { milestone: { title: 'v2' } }), hit(pid, 3)])
			.on('GET', '/repos/acme/web/milestones', [
				{ node_id: 'M1', number: 1, title: 'v1', description: null, due_on: '2026-11-01T00:00:00Z', state: 'closed' },
				{ node_id: 'M2', number: 2, title: 'v2', description: null, due_on: '2027-01-01T00:00:00Z', state: 'open' }
			])
			.install();
		expect((await keys(cookie, 'fixVersion IN releasedVersions()')).keys).toEqual(['APP-1']);
		expect((await keys(cookie, 'fixVersion IN unreleasedVersions(APP)')).keys).toEqual(['APP-2']);
		expect((await keys(cookie, 'fixVersion IN unreleasedVersions(NOPE)')).keys).toEqual([]);
		expect(gh.ops().filter((o) => o.startsWith('GET '))).toEqual(['GET /repos/acme/web/milestones', 'GET /repos/acme/web/milestones', 'GET /repos/acme/web/milestones']);
		expect(gh.ops()).not.toContain('SearchHistory');
		expect(gh.ops()).not.toContain('SearchLinks');
	});

	it('a repo whose milestones GitHub refuses makes the search partial, not an error', async () => {
		const { cookie, pid } = await setup();
		mock([hit(pid, 1, { milestone: { title: 'v1' } })])
			.on('GET', '/repos/acme/web/milestones', Response.json({ message: 'Not Found' }, { status: 404 }))
			.install();
		expect(await keys(cookie, 'fixVersion IN releasedVersions()')).toEqual({ keys: [], partial: true });
	});

	it(`milestones are read from at most ${SEARCH_VERSION_REPOS} repos`, async () => {
		const { cookie, sid, pid } = await setup();
		for (let i = 0; i < 12; i++) await env.DB.prepare('insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, ?3)').bind(sid, `R_m${i}`, `acme/m${i}`).run();
		const names = new Map<string, string>([['R_1', 'acme/web']]);
		for (let i = 0; i < 12; i++) names.set(`R_m${i}`, `acme/m${i}`);
		const gh = mockGitHub()
			.graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id })) }))
			.graphql('ReposById', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map((id) => ({ id, nameWithOwner: names.get(id) })) }))
			.graphql('Search', { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [hit(pid, 1)] } })
			.on('GET', /^\/repos\/acme\/[\w-]+\/milestones/, [])
			.install();
		const r = await keys(cookie, 'fixVersion IN releasedVersions()');
		expect(r.partial).toBe(true);
		expect(gh.ops().filter((o) => o.startsWith('GET '))).toHaveLength(SEARCH_VERSION_REPOS);
	});

	it('linkType reads blocking links in one call and the clones and causes markers from the body', async () => {
		const { cookie, pid } = await setup();
		const ref = { id: 'I_9', number: 9, title: 't', state: 'OPEN', repository: { id: 'R_1', nameWithOwner: 'acme/web' } };
		const body = 'Text\n\n<!-- boardapp:links -->\n<!-- boardapp:rel causes I_7 APP-7 -->\n<!-- /boardapp:links -->';
		const gh = mock([hit(pid, 1), hit(pid, 2, { body }), hit(pid, 3)])
			.graphql('SearchLinks', {
				nodes: [
					{ id: 'I_1', reactionGroups: [], blockedBy: { nodes: [] }, blocking: { nodes: [ref] } },
					{ id: 'I_2', reactionGroups: [], blockedBy: { nodes: [] }, blocking: { nodes: [] } },
					{ id: 'I_3', reactionGroups: [], blockedBy: { nodes: [ref] }, blocking: { nodes: [] } }
				]
			})
			.install();
		expect((await keys(cookie, 'linkType = blocks')).keys).toEqual(['APP-1']);
		expect((await keys(cookie, 'linkType = causes')).keys).toEqual(['APP-2']);
		expect((await keys(cookie, 'linkType = "is blocked by"')).keys).toEqual(['APP-3']);
		expect(gh.gqlCalls('SearchLinks')).toHaveLength(3);
		expect(gh.ops()).not.toContain('SearchHistory');
		expect(gh.ops().filter((o) => o.startsWith('GET '))).toEqual([]);
	});

	it('linkTypesOf ignores markers outside the hidden links block', () => {
		expect(linkTypesOf(undefined, 'see <!-- boardapp:rel clones I_1 APP-1 -->')).toEqual([]);
		expect(linkTypesOf({ blocking: { nodes: [null] }, blockedBy: { nodes: [] } }, '')).toEqual([]);
		expect(linkTypesOf(undefined, '<!-- boardapp:links -->\n<!-- boardapp:rel clones I_1 APP-1 -->\n<!-- boardapp:rel is cloned by I_2 APP-2 -->\n<!-- /boardapp:links -->').sort()).toEqual([
			'clones',
			'is cloned by'
		]);
	});

	it('linkTypesOf reads the duplicates markers (row 70), which do not close anything', () => {
		const body = 'Text\n\n<!-- boardapp:links -->\n<!-- boardapp:rel duplicates I_3 APP-3 -->\n<!-- boardapp:rel is duplicated by I_4 APP-4 -->\n<!-- /boardapp:links -->';
		expect(linkTypesOf(undefined, body).sort()).toEqual(['duplicates', 'is duplicated by']);
	});
});
