import { afterEach, describe, expect, it, vi } from 'vitest';
import { project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const TYPES = [
	{ id: 'IT_1', name: 'Task', color: 'YELLOW', description: 'A piece of work', isEnabled: true },
	{ id: 'IT_2', name: 'Feature', color: 'BLUE', description: null, isEnabled: false }
];
const org = (admin: boolean) => ({ organization: { id: 'O_1', login: 'acme', viewerCanAdminister: admin, issueTypes: { nodes: TYPES } } });

describe('organization work types', () => {
	it('lists every type (enabled or not) and says who can manage them', async () => {
		const me = await signIn('ot-admin');
		const sid = await seedSpace(me.userId);
		mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('OrgIssueTypes', org(true));
		const r = (await (await call(`/api/spaces/${sid}/org-work-types`, { cookie: me.cookie })).json()) as { canManage: boolean; note: string | null; types: { name: string; isEnabled: boolean }[] };
		expect(r).toMatchObject({ canManage: true, note: null });
		expect(r.types.map((t) => [t.name, t.isEnabled])).toEqual([
			['Task', true],
			['Feature', false]
		]);

		mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('OrgIssueTypes', org(false));
		const ro = (await (await call(`/api/spaces/${sid}/org-work-types`, { cookie: me.cookie })).json()) as { canManage: boolean; note: string };
		expect(ro.canManage).toBe(false);
		expect(ro.note).toMatch(/Only organization admins/);
	});

	it('a personal account space is read-only without asking GitHub for types', async () => {
		const me = await signIn('ot-user');
		const sid = await seedSpace(me.userId);
		const gh = mockGitHub().graphql('Space', { project: { ...project(), owner: { __typename: 'User', id: 'U_1', login: 'ot-user' } }, issues: [] });
		const r = (await (await call(`/api/spaces/${sid}/org-work-types`, { cookie: me.cookie })).json()) as { ownerType: string; canManage: boolean; note: string; types: unknown[] };
		expect(r).toMatchObject({ ownerType: 'User', canManage: false, types: [] });
		expect(r.note).toMatch(/personal account/);
		expect(gh.ops()).not.toContain('OrgIssueTypes');
	});

	it('an org admin creates a type; duplicates are refused before GitHub; non-admins are refused', async () => {
		const me = await signIn('ot-maker');
		const sid = await seedSpace(me.userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('OrgIssueTypes', org(true))
			.graphql('CreateIssueType', (c) => ({ createIssueType: { issueType: { id: 'IT_3', isEnabled: true, ...((c as GqlCall).variables.input as object) } } }));
		const res = await call(`/api/spaces/${sid}/org-work-types`, { method: 'POST', cookie: me.cookie, body: json({ name: 'Spike', color: 'PINK', description: 'Time-boxed research' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'IT_3', name: 'Spike', color: 'PINK', isEnabled: true });
		expect(gh.gqlCalls('CreateIssueType')[0]!.variables.input).toEqual({ ownerId: 'O_1', name: 'Spike', color: 'PINK', description: 'Time-boxed research', isEnabled: true });

		const dup = mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('OrgIssueTypes', org(true));
		expect((await call(`/api/spaces/${sid}/org-work-types`, { method: 'POST', cookie: me.cookie, body: json({ name: 'task', color: 'RED' }) })).status).toBe(409);
		expect(dup.ops()).not.toContain('CreateIssueType');

		const member = mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('OrgIssueTypes', org(false));
		expect((await call(`/api/spaces/${sid}/org-work-types`, { method: 'POST', cookie: me.cookie, body: json({ name: 'Spike', color: 'PINK' }) })).status).toBe(403);
		expect(member.ops()).not.toContain('CreateIssueType');
	});

	it('an org admin renames, recolours and disables a type; unknown ids and GitHub refusals are clear errors', async () => {
		const me = await signIn('ot-editor');
		const sid = await seedSpace(me.userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('OrgIssueTypes', org(true))
			.graphql('UpdateIssueType', (c) => ({ updateIssueType: { issueType: { ...TYPES[1], ...((c as GqlCall).variables.input as object), id: 'IT_2' } } }));
		const res = await call(`/api/spaces/${sid}/org-work-types/IT_2`, { method: 'PATCH', cookie: me.cookie, body: json({ name: 'Improvement', color: 'GREEN', isEnabled: true }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'IT_2', name: 'Improvement', color: 'GREEN', isEnabled: true });
		expect(gh.gqlCalls('UpdateIssueType')[0]!.variables.input).toEqual({ issueTypeId: 'IT_2', name: 'Improvement', color: 'GREEN', isEnabled: true });

		mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('OrgIssueTypes', org(true));
		expect((await call(`/api/spaces/${sid}/org-work-types/IT_9`, { method: 'PATCH', cookie: me.cookie, body: json({ isEnabled: false }) })).status).toBe(404);

		mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('OrgIssueTypes', org(true))
			.graphql('UpdateIssueType', new Response(JSON.stringify({ errors: [{ type: 'UNPROCESSABLE', message: 'Name is reserved' }] })));
		const bad = await call(`/api/spaces/${sid}/org-work-types/IT_1`, { method: 'PATCH', cookie: me.cookie, body: json({ name: 'Issue' }) });
		expect(bad.status).toBe(422);
		expect(((await bad.json()) as { error: { message: string } }).error.message).toMatch(/GitHub refused the change/);
	});
});
