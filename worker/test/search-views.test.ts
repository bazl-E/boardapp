import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { issue, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

/** GET /search reads the signed-in person's view history (D1 item_views) only when the query names lastViewed or workItemHistory(). */

async function setup(login?: string) {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	const pid = (await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>())!.project_node_id;
	return { cookie, userId, pid };
}

function hit(pid: string, n: number) {
	const base = issue(n);
	return {
		__typename: 'Issue',
		...base,
		body: '',
		comments: { nodes: [] },
		author: { login: 'alex', avatarUrl: null },
		createdAt: '2026-11-01T00:00:00Z',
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
	const d = (await res.json()) as { results: { item: { key: string } }[] };
	return d.results.map((r) => r.item.key);
}

const view = (userId: string, id: string, daysAgo: number) =>
	env.DB.prepare('insert into item_views (user_id, issue_node_id, viewed_at) values (?1, ?2, ?3)')
		.bind(userId, id, new Date(Date.now() - daysAgo * 86400_000).toISOString())
		.run();

describe('search: lastViewed and workItemHistory()', () => {
	it('filters and sorts by the view dates without extra GitHub reads', async () => {
		const { cookie, userId, pid } = await setup();
		await view(userId, 'I_1', 1);
		await view(userId, 'I_2', 30);
		const gh = mock([hit(pid, 1), hit(pid, 2), hit(pid, 3)]).install();
		expect(await keys(cookie, 'lastViewed >= -7d')).toEqual(['APP-1']);
		expect(await keys(cookie, 'lastViewed < -7d')).toEqual(['APP-2']);
		expect(await keys(cookie, 'hierarchyLevel >= -1 ORDER BY lastViewed DESC')).toEqual(['APP-1', 'APP-2', 'APP-3']);
		expect(await keys(cookie, 'issue IN workItemHistory()')).toEqual(['APP-1', 'APP-2']);
		expect(await keys(cookie, 'issue NOT IN workItemHistory()')).toEqual(['APP-3']);
		expect(gh.ops()).not.toContain('SearchHistory');
		expect(gh.ops()).not.toContain('SearchLinks');
		expect(gh.ops().filter((o) => o.startsWith('GET '))).toEqual([]);
	});

	it('each person reads only their own views', async () => {
		const a = await setup('viewer-a');
		const b = await setup('viewer-b');
		await view(a.userId, 'I_1', 1);
		await view(b.userId, 'I_3', 1);
		mock([hit(a.pid, 1), hit(a.pid, 2), hit(a.pid, 3)]).install();
		expect(await keys(a.cookie, 'issue IN workItemHistory()')).toEqual(['APP-1']);
		expect(await keys(b.cookie, 'issue IN workItemHistory()')).toEqual(['APP-3']);
	});

	it('queries that do not name it are unaffected by stored views', async () => {
		const { cookie, userId, pid } = await setup();
		await view(userId, 'I_1', 1);
		mock([hit(pid, 1), hit(pid, 2)]).install();
		expect(await keys(cookie, 'hierarchyLevel >= 0')).toEqual(['APP-1', 'APP-2']);
		expect(await keys(cookie, 'hierarchyLevel >= 0 ORDER BY updated')).toEqual(['APP-1', 'APP-2']);
	});
});
