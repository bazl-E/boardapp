import { afterEach, describe, expect, it, vi } from 'vitest';
import { issue, itemsPage, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('archive', () => {
	it('archives and restores the Project item', async () => {
		const { cookie, userId } = await signIn('archive-1');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] }, { project: project(), issues: [issue(1)] })
			.graphql('ArchiveItem', { archiveProjectV2Item: { item: { id: 'PVTI_1' } } })
			.graphql('UnarchiveItem', { unarchiveProjectV2Item: { item: { id: 'PVTI_1' } } });
		expect((await call('/api/items/I_1/archive', { cookie, method: 'POST', body: JSON.stringify({ sid }) })).status).toBe(200);
		expect(gh.gqlCalls('ArchiveItem')[0]!.variables).toEqual({ pid: 'PVT_p1', item: 'PVTI_1' });
		expect((await call(`/api/items/I_1/archive?sid=${sid}`, { cookie, method: 'DELETE' })).status).toBe(200);
		expect(gh.gqlCalls('UnarchiveItem')[0]!.variables).toEqual({ pid: 'PVT_p1', item: 'PVTI_1' });
	});

	it('lists only archived issues', async () => {
		const { cookie, userId } = await signIn('archive-2');
		const sid = await seedSpace(userId);
		const a = issue(1);
		const b = issue(2);
		b.projectItems.nodes[0]!.isArchived = true;
		const page = itemsPage([a, b]);
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('ArchivedItems', page);
		const res = await call(`/api/spaces/${sid}/archived`, { cookie });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { items: { key: string }[] }).items.map((x) => x.key)).toEqual(['APP-2']);
		// GitHub's `items` leaves archived items out by default (found on real GitHub): the query must ask for them.
		expect(gh.gqlCalls('ArchivedItems')[0]!.query).toContain('archivedStates: [ARCHIVED]');
		expect(gh.gqlCalls('Items')).toHaveLength(0);
	});
});
