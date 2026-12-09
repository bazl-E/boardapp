import { afterEach, describe, expect, it, vi } from 'vitest';
import { looksLikeQuery } from '../src/handlers/live';
import { issue, PID, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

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

	it('pushes assignee to GitHub search and filters status by name after fetching', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const row = await (await import('cloudflare:test')).env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>();
		const pid = row!.project_node_id;
		const fix = (h: ReturnType<typeof hit>) => ({ ...h, projectItems: { nodes: h.projectItems.nodes.map((x) => ({ ...x, project: { id: pid } })) } });
		const gh = mockGitHub().graphql('Search', {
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

	it('a broken query is a 400 with the error position', async () => {
		const { cookie, userId } = await signIn();
		await seedSpace(userId);
		mockGitHub();
		const res = await call(`/api/search?q=${encodeURIComponent('status = ')}`, { cookie });
		expect(res.status).toBe(400);
		const d = (await res.json()) as { error: { code: string; details: { start: number; end: number } } };
		expect(d.error.code).toBe('invalid_query');
		expect(d.error.details.start).toBeGreaterThanOrEqual(7);
	});
});
