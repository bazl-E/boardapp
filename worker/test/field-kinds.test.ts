// Batch F: custom field kinds (config `fieldKinds`), value checks, and Required layout fields on create and on moves to done.
import type { SpaceConfig } from '@boardapp/shared';
import { decodeConfig } from '@boardapp/shared/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, PID, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const EFFORT = { __typename: 'ProjectV2Field', id: 'F_effort', name: 'Effort', dataType: 'NUMBER' };
const AREA = { __typename: 'ProjectV2Field', id: 'F_area', name: 'Area', dataType: 'TEXT' };
const LINK = { __typename: 'ProjectV2Field', id: 'F_link', name: 'Spec', dataType: 'TEXT' };

/** A space whose Project has Effort (number), Area (text, dependent dropdown) and Spec (text, URL); README writes stick. */
function space(cfg: SpaceConfig, perm = 'ADMIN', issues: unknown[] = []) {
	const base = project({ config: cfg });
	const p = { ...base, fields: { nodes: [...base.fields.nodes, EFFORT, AREA, LINK] }, repositories: { nodes: [{ ...REPO, viewerPermission: perm }] } };
	const gh = mockGitHub()
		.graphql('Space', () => ({ project: structuredClone(p), issues }))
		.graphql('ProjectReadme', () => ({ node: { id: PID, readme: p.readme } }))
		.graphql('UpdateReadme', (c) => {
			p.readme = (c as GqlCall).variables.readme as string;
			return { updateProjectV2: { projectV2: { id: PID } } };
		});
	return { gh, p, cfg: () => decodeConfig(p.readme) };
}
const kinds = (): SpaceConfig =>
	config({ fieldKinds: { F_area: { k: 'cascade', o: { Web: ['Chrome', 'Safari'], Mobile: [] } }, F_link: { k: 'url' } } });

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	return { cookie, sid: await seedSpace(userId) };
}

describe('field kinds', () => {
	it('lists fields with their kind settings', async () => {
		const { cookie, sid } = await setup();
		space(kinds());
		const res = await call(`/api/spaces/${sid}/custom-fields`, { cookie });
		const { fields } = (await res.json()) as { fields: { id: string; kind?: string; tree?: unknown }[] };
		expect(fields.find((f) => f.id === 'F_area')).toMatchObject({ kind: 'cascade', tree: { Web: ['Chrome', 'Safari'], Mobile: [] } });
		expect(fields.find((f) => f.id === 'F_link')).toMatchObject({ kind: 'url' });
		expect(fields.find((f) => f.id === 'F_effort')!.kind).toBeUndefined();
	});

	it('creates a formula field as a NUMBER field and saves its formula in the config', async () => {
		const { cookie, sid } = await setup();
		const s = space(config());
		s.gh.graphql('CreateField', { createProjectV2Field: { projectV2Field: { __typename: 'ProjectV2Field', id: 'F_total', name: 'Total', dataType: 'NUMBER' } } });
		const res = await call(`/api/spaces/${sid}/fields`, { method: 'POST', cookie, body: json({ name: 'Total', dataType: 'TEXT', kind: 'formula', formula: '{effort} * 2 + {story points}' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'F_total', dataType: 'NUMBER', kind: 'formula', formula: '{Effort} * 2 + {Story points}' });
		expect(s.gh.gqlCalls('CreateField')[0]!.variables.input).toMatchObject({ dataType: 'NUMBER', name: 'Total' });
		expect(s.cfg().fieldKinds).toEqual({ F_total: { k: 'formula', f: '{Effort} * 2 + {Story points}' } });
	});

	it('refuses a formula that reads an unknown or text field, before creating anything', async () => {
		const { cookie, sid } = await setup();
		const s = space(config());
		const res = await call(`/api/spaces/${sid}/fields`, { method: 'POST', cookie, body: json({ name: 'Total', dataType: 'TEXT', kind: 'formula', formula: '{Area} + 1' }) });
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: { message: string } }).error.message).toBe('No number field named "Area"');
		expect(s.gh.ops()).toEqual(['Space']);
	});

	it('only admins set field kinds', async () => {
		const { cookie, sid } = await setup();
		const s = space(config(), 'WRITE');
		const res = await call(`/api/spaces/${sid}/fields`, { method: 'POST', cookie, body: json({ name: 'Done', dataType: 'TEXT', kind: 'checkbox' }) });
		expect(res.status).toBe(403);
		expect(s.gh.ops()).toEqual(['Space']);
	});

	it('edits a dependent dropdown tree and drops the entry when the field is deleted', async () => {
		const { cookie, sid } = await setup();
		const s = space(kinds());
		s.gh.graphql('DeleteField', { deleteProjectV2Field: { projectV2Field: { id: 'F_area' } } });
		const res = await call(`/api/spaces/${sid}/fields/F_area`, { method: 'PATCH', cookie, body: json({ tree: { Web: ['Firefox'], Desktop: ['Linux'] } }) });
		expect(res.status).toBe(200);
		expect(s.cfg().fieldKinds!.F_area).toEqual({ k: 'cascade', o: { Web: ['Firefox'], Desktop: ['Linux'] } });
		expect((await call(`/api/spaces/${sid}/fields/F_area`, { method: 'DELETE', cookie })).status).toBe(204);
		expect(s.cfg().fieldKinds).toEqual({ F_link: { k: 'url' } });
	});

	it('checks and normalizes values of our own kinds', async () => {
		const { cookie, sid } = await setup();
		const s = space(kinds(), 'ADMIN', [issue(1)]);
		s.gh
			.graphql('SetCustomValue', { updateProjectV2ItemFieldValue: { clientMutationId: null } })
			.graphql('ClearCustomValue', { clearProjectV2ItemFieldValue: { clientMutationId: null } })
			.graphql('Issue', () => ({ node: issue(1) }));
		const put = (fid: string, value: unknown) => call(`/api/items/I_1/custom/${fid}`, { cookie, method: 'PUT', body: json({ sid, value }) });
		expect((await put('F_area', 'web > safari')).status).toBe(200);
		expect(s.gh.gqlCalls('SetCustomValue')[0]!.variables.value).toEqual({ text: 'Web > Safari' });
		const bad = await put('F_area', 'Web > Edge');
		expect(bad.status).toBe(400);
		expect(((await bad.json()) as { error: { message: string } }).error.message).toBe('"Edge" is not an option under "Web"');
		expect((await put('F_link', 'not a url')).status).toBe(400);
		expect((await put('F_link', null)).status).toBe(200);
		expect(s.gh.gqlCalls('ClearCustomValue')).toHaveLength(1);
	});
});

describe('required layout fields', () => {
	const required = (): SpaceConfig => config({ fieldLayouts: { Bug: { order: [], hidden: [], required: ['priority', 'assignee'] } } });

	it('refuses a create that leaves required fields empty, before writing to GitHub', async () => {
		const { cookie, sid } = await setup();
		const s = space(required());
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', type: 'Bug', title: 'Crash', clientRequestId: crypto.randomUUID() }) });
		expect(res.status).toBe(400);
		const e = (await res.json()) as { error: { code: string; message: string; details: { required: string[] } } };
		expect(e.error.code).toBe('required_fields');
		expect(e.error.message).toBe('Assignee and Priority are required for Bug items.');
		expect(e.error.details.required).toEqual(['assignee', 'priority']);
		expect(s.gh.ops()).toEqual(['Space']);
	});

	it('lets other types and complete creates through', async () => {
		const { cookie, sid } = await setup();
		const s = space(required());
		s.gh
			.on('GET', /^\/repos\/acme\/web\/issues\?/, [])
			.on('POST', '/repos/acme/web/issues', { node_id: 'I_5', number: 5 })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
			.graphql('CreateItemFields', {})
			.graphql('Issue', { node: issue(5) });
		const body = { repo: 'R_1', type: 'Bug', title: 'Crash', assignees: ['alice'], fields: [{ field: 'priority', value: 'p_high' }], clientRequestId: crypto.randomUUID() };
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json(body) });
		expect(res.status, await res.clone().text()).toBe(200);
	});

	it('blocks a move to a done status while required fields are empty', async () => {
		const { cookie, sid } = await setup();
		const cfg = config({ fieldLayouts: { Task: { order: [], hidden: [], required: ['priority'] } } });
		const s = space(cfg, 'ADMIN', [issue(1, { statusId: 'st_prog' })]);
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(409);
		const e = (await res.json()) as { error: { code: string; message: string; details: { required: string[] } } };
		expect(e.error.code).toBe('required_fields');
		expect(e.error.message).toBe('Priority is required for Task items. Fill them in before moving to "Done".');
		expect(e.error.details.required).toEqual(['priority']);
		expect(s.gh.ops()).toEqual(['Space']);
	});

	it('does not block moves to other statuses', async () => {
		const { cookie, sid } = await setup();
		const cfg = config({ fieldLayouts: { Task: { order: [], hidden: [], required: ['priority'] } } });
		const s = space(cfg, 'ADMIN', [issue(1, { statusId: 'st_todo' })]);
		s.gh.graphql('SetField', { set: { clientMutationId: null } }).graphql('Issue', { node: issue(1, { statusId: 'st_prog' }) });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
	});
});
