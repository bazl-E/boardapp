import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('start date and component lead', () => {
	it('creates the Start date field on first use, then sets the value', async () => {
		const { cookie, userId } = await signIn('start-1');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.graphql('CreateField', { createProjectV2Field: { projectV2Field: { __typename: 'ProjectV2Field', id: 'F_start', name: 'Start date', dataType: 'DATE' } } })
			.graphql('SetCustomValue', { updateProjectV2ItemFieldValue: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1) });
		const res = await call('/api/items/I_1/start-date', { cookie, method: 'PUT', body: json({ sid, date: '2026-12-14' }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { custom: Record<string, string> }).custom).toEqual({ F_start: '2026-12-14' });
		expect(gh.gqlCalls('CreateField')[0]!.variables).toEqual({ input: { projectId: 'PVT_p1', dataType: 'DATE', name: 'Start date' } });
		expect(gh.gqlCalls('SetCustomValue')[0]!.variables).toMatchObject({ field: 'F_start', value: { date: '2026-12-14' } });
	});

	it('a new item without an assignee goes to its component lead', async () => {
		const { cookie, userId } = await signIn('lead-1');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: config({ components: { API: { lead: 'ann' } } }) }), issues: [] })
			.on('GET', /^\/repos\/acme\/web\/issues\?/, [])
			.on('POST', '/repos/acme/web/issues', { node_id: 'I_5', number: 5, body: '' })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
			.graphql('CreateItemFields', {})
			.graphql('Issue', { node: issue(5) });
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', title: 'S', labels: ['component:API'], clientRequestId: crypto.randomUUID() }) });
		expect(res.status).toBe(200);
		const post = gh.calls.find((c) => c.kind === 'rest' && c.method === 'POST') as { body: { assignees?: string[] } };
		expect(post.body.assignees).toEqual(['ann']);
	});
});
