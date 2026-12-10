import { afterEach, describe, expect, it, vi } from 'vitest';
import { project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const TEAM = {
	__typename: 'ProjectV2SingleSelectField',
	id: 'F_team',
	name: 'Team',
	dataType: 'SINGLE_SELECT',
	options: [
		{ id: 'o_web', name: 'Web', color: 'BLUE', description: '' },
		{ id: 'o_mob', name: 'Mobile', color: 'GREEN', description: '' }
	]
};
function withTeam() {
	const p = project();
	return { ...p, fields: { nodes: [...p.fields.nodes, TEAM] } };
}
async function setup() {
	const { cookie, userId } = await signIn('alice');
	return { cookie, sid: await seedSpace(userId) };
}

describe('fields screen routes', () => {
	it('creates a single select field with options', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: withTeam(), issues: [] })
			.graphql('CreateField', { createProjectV2Field: { projectV2Field: { __typename: 'ProjectV2SingleSelectField', id: 'F_new', name: 'Risk', dataType: 'SINGLE_SELECT', options: [{ id: 'o1', name: 'Low', color: 'GRAY', description: '' }] } } });
		const res = await call(`/api/spaces/${sid}/fields`, { method: 'POST', cookie, body: json({ name: 'Risk', dataType: 'SINGLE_SELECT', options: [{ name: 'Low' }] }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'F_new', name: 'Risk', dataType: 'SINGLE_SELECT', options: [{ id: 'o1', name: 'Low' }] });
		expect(gh.gqlCalls('CreateField')[0]!.variables.input).toMatchObject({ dataType: 'SINGLE_SELECT', name: 'Risk', singleSelectOptions: [{ name: 'Low', color: 'GRAY' }] });
	});

	it('refuses a duplicate name', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('Space', { project: withTeam(), issues: [] });
		const res = await call(`/api/spaces/${sid}/fields`, { method: 'POST', cookie, body: json({ name: 'team', dataType: 'TEXT' }) });
		expect(res.status).toBe(409);
	});

	it('renames and edits options keeping existing option ids', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: withTeam(), issues: [] })
			.graphql('UpdateField', { updateProjectV2Field: { projectV2Field: { ...TEAM, name: 'Squad' } } });
		const res = await call(`/api/spaces/${sid}/fields/F_team`, { method: 'PATCH', cookie, body: json({ name: 'Squad', options: [{ id: 'o_web', name: 'Web app' }, { name: 'Data' }], deletes: ['o_mob'] }) });
		expect(res.status).toBe(200);
		const input = gh.gqlCalls('UpdateField')[0]!.variables.input as { name: string; singleSelectOptions: { id?: string; name: string }[] };
		expect(input.name).toBe('Squad');
		expect(input.singleSelectOptions.map((o) => [o.id, o.name])).toEqual([
			['o_web', 'Web app'],
			[undefined, 'Data']
		]);
	});

	it('removes only the options named in deletes, and refuses to drop one it was not told about (409)', async () => {
		const { cookie, sid } = await setup();
		// Mobile is neither kept nor named: it was added on github.com after the page loaded, so nothing is written.
		const gh = mockGitHub().graphql('Space', { project: withTeam(), issues: [] }, { project: withTeam(), issues: [] }).graphql('UpdateField', { updateProjectV2Field: { projectV2Field: TEAM } });
		const res = await call(`/api/spaces/${sid}/fields/F_team`, { method: 'PATCH', cookie, body: json({ options: [{ id: 'o_web', name: 'Web' }] }) });
		expect(res.status).toBe(409);
		expect(((await res.json()) as { error: { message: string } }).error.message).toContain('Mobile');
		expect(gh.gqlCalls('UpdateField')).toHaveLength(0);
		// Named in deletes: removed.
		const ok = await call(`/api/spaces/${sid}/fields/F_team`, { method: 'PATCH', cookie, body: json({ options: [{ id: 'o_web', name: 'Web' }], deletes: ['o_mob'] }) });
		expect(ok.status).toBe(200);
		const input = gh.gqlCalls('UpdateField')[0]!.variables.input as { singleSelectOptions: { id?: string }[] };
		expect(input.singleSelectOptions.map((o) => o.id)).toEqual(['o_web']);
	});

	it('deletes a custom field but not one of the space fields', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: withTeam(), issues: [] }, { project: withTeam(), issues: [] })
			.graphql('DeleteField', { deleteProjectV2Field: { projectV2Field: { id: 'F_team' } } });
		expect((await call(`/api/spaces/${sid}/fields/F_team`, { method: 'DELETE', cookie })).status).toBe(204);
		expect(gh.gqlCalls('DeleteField')[0]!.variables.input).toEqual({ fieldId: 'F_team' });
		expect((await call(`/api/spaces/${sid}/fields/F_status`, { method: 'DELETE', cookie })).status).toBe(400);
	});
});
