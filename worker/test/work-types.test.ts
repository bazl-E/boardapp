import { buildSchema, getVariableValues, parse, validate, type OperationDefinitionNode } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WT_DOCS } from '../src/workTypes';
import schemaSdl from './fixtures/github-schema.graphql?raw';
import { issue, itemsPage, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

/** GitHub's default issue types on a personal account. */
const PERSONAL = [
	{ id: 'IT_task', name: 'Task', color: 'YELLOW', description: 'A task', isEnabled: true },
	{ id: 'IT_bug', name: 'Bug', color: 'RED', description: 'A bug', isEnabled: true },
	{ id: 'IT_feat', name: 'Feature', color: 'BLUE', description: 'A feature', isEnabled: true }
];

/** A personal-account project owned by `owner`; the caller has `perm` on the repo. */
function personal(owner: string, perm: 'ADMIN' | 'WRITE' | 'READ', canUpdate = true) {
	return { ...project(), viewerCanUpdate: canUpdate, owner: { __typename: 'User', id: `U_${owner}`, login: owner }, repositories: { nodes: [{ ...REPO, viewerPermission: perm }] } };
}
const typesReply = (owner: string, perm: string, nodes = PERSONAL) => ({
	repository: { viewerPermission: perm, owner: { __typename: 'User', id: `U_${owner}`, login: owner }, issueTypes: { nodes } }
});

type WT = { name: string; source: string; level: number };

describe('hybrid work types', () => {
	it('a personal owner with Task/Bug/Feature gives hybrid types; a writer gets the missing type: labels', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner1', 'WRITE'), issues: [] })
			.graphql('IssueTypes', typesReply('owner1', 'WRITE'))
			.on('GET', /^\/repos\/acme\/web\/labels/, [{ name: 'type:story', color: '63ba3c', description: null }])
			.on('POST', '/repos/acme/web/labels', {});
		const res = await call(`/api/spaces/${sid}/work-types`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { mode: string; workTypes: WT[] };
		expect(d.mode).toBe('hybrid');
		const by = Object.fromEntries(d.workTypes.map((t) => [t.name, t]));
		expect(by.Epic).toMatchObject({ source: 'label', level: 1 });
		expect(by.Story).toMatchObject({ source: 'label', level: 0 });
		expect(by.Subtask).toMatchObject({ source: 'label', level: -1 });
		expect(by.Task).toMatchObject({ source: 'native', level: 0 });
		expect(by.Bug).toMatchObject({ source: 'native', level: 0 });
		expect(by.Feature).toMatchObject({ source: 'native', level: 0 });
		expect(gh.gqlCalls('CreateIssueType')).toEqual([]); // not the owner
		const posts = gh.calls.filter((c) => c.kind === 'rest' && c.method === 'POST').map((c) => (c as { body: { name: string } }).body.name);
		expect(posts).toEqual(['type:epic', 'type:subtask']);
	});

	it('a read-only GET creates nothing', async () => {
		const { cookie, userId } = await signIn('carol');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner2', 'READ', false), issues: [] })
			.graphql('IssueTypes', typesReply('owner2', 'READ'));
		const res = await call(`/api/spaces/${sid}/work-types`, { cookie });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { mode: string }).mode).toBe('hybrid');
		expect(gh.ops()).toEqual(['Space', 'IssueTypes']);
	});

	it('the owner (admin) gets the missing native types created once, then all five are native', async () => {
		const { cookie, userId } = await signIn('owner3');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner3', 'ADMIN'), issues: [] })
			.graphql('IssueTypes', typesReply('owner3', 'ADMIN'))
			.graphql('CreateIssueType', (c) => {
				const input = (c as GqlCall).variables.input as { name: string; color: string };
				return { createIssueType: { issueType: { id: `IT_${input.name}`, name: input.name, color: input.color, description: null, isEnabled: true } } };
			});
		const res = await call(`/api/spaces/${sid}/work-types`, { cookie });
		const d = (await res.json()) as { mode: string; workTypes: WT[] };
		expect(d.mode).toBe('native');
		expect(d.workTypes.filter((t) => t.source === 'native').map((t) => t.name)).toEqual(['Epic', 'Story', 'Task', 'Bug', 'Subtask', 'Feature']);
		const creates = gh.gqlCalls('CreateIssueType');
		expect(creates.map((c) => (c.variables.input as { name: string }).name)).toEqual(['Epic', 'Story', 'Subtask']);
		expect((creates[0]!.variables.input as { ownerId: string }).ownerId).toBe('U_owner3');
		// The documents and the variables the handler sends are valid for GitHub's schema.
		const schema = buildSchema(schemaSdl, { assumeValidSDL: true, assumeValid: true });
		for (const c of [...creates, ...gh.gqlCalls('IssueTypes')]) {
			const doc = parse(c.query);
			expect(validate(schema, doc)).toEqual([]);
			const op = doc.definitions[0] as OperationDefinitionNode;
			expect(getVariableValues(schema, op.variableDefinitions ?? [], c.variables).errors ?? []).toEqual([]);
		}
	});

	it('a refused native type create falls back to labels', async () => {
		const { cookie, userId } = await signIn('owner4');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner4', 'ADMIN'), issues: [] })
			.graphql('IssueTypes', typesReply('owner4', 'ADMIN'))
			.graphql('CreateIssueType', new Response(JSON.stringify({ data: { createIssueType: null }, errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible' }] })))
			.on('GET', /^\/repos\/acme\/web\/labels/, [])
			.on('POST', '/repos/acme/web/labels', {});
		const d = (await (await call(`/api/spaces/${sid}/work-types`, { cookie })).json()) as { mode: string; workTypes: WT[] };
		expect(d.mode).toBe('hybrid');
		expect(gh.gqlCalls('CreateIssueType')).toHaveLength(1);
		expect(d.workTypes.find((t) => t.name === 'Epic')!.source).toBe('label');
	});

	it('creating an epic on a personal owner adds type:epic and no native type', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner5', 'WRITE'), issues: [] })
			.graphql('IssueTypes', typesReply('owner5', 'WRITE'))
			.on('GET', /^\/repos\/acme\/web\/issues\?/, [])
			.on('POST', '/repos/acme/web/issues', { node_id: 'I_5', number: 5, body: '' })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
			.graphql('Issue', { node: { ...issue(5), issueType: null, labels: { nodes: [{ name: 'type:epic', color: 'x', description: null }] } } });
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', type: 'Epic', title: 'E', labels: ['ui', 'type:task'], clientRequestId: crypto.randomUUID() }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { type: string }).type).toBe('Epic');
		const post = gh.calls.find((c) => c.kind === 'rest' && c.method === 'POST' && c.path === '/repos/acme/web/issues') as { body: Record<string, unknown> };
		expect(post.body.labels).toEqual(['ui', 'type:epic']);
		expect(post.body.type).toBeUndefined();
	});

	it('changing a story (label) to a bug sets native Bug and removes only the type label', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const story = { ...issue(1), issueType: null, labels: { nodes: [{ name: 'type:story', color: 'x', description: null }, { name: 'ui', color: 'x', description: null }] } };
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner6', 'WRITE'), issues: [story] })
			.graphql('IssueTypes', typesReply('owner6', 'WRITE'))
			.on('DELETE', /^\/repos\/acme\/web\/issues\/1\/labels\//, [])
			.on('PATCH', '/repos/acme/web/issues/1', {})
			.graphql('Issue', { node: { ...issue(1), issueType: { name: 'Bug' }, labels: { nodes: [{ name: 'ui', color: 'x', description: null }] } } });
		const res = await call('/api/items/I_1', { method: 'PATCH', cookie, body: json({ sid, type: 'Bug' }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { type: string }).type).toBe('Bug');
		const rest = gh.calls.filter((c) => c.kind === 'rest');
		expect(rest.map((c) => `${(c as { method: string }).method} ${(c as { path: string }).path}`)).toEqual([
			'DELETE /repos/acme/web/issues/1/labels/type%3Astory',
			'PATCH /repos/acme/web/issues/1'
		]);
		expect((rest[1] as { body: unknown }).body).toEqual({ type: 'Bug' });
	});

	it('changing a native bug to a story clears the native type and adds type:story', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const bug = { ...issue(1), issueType: { name: 'Bug' } };
		const gh = mockGitHub()
			.graphql('Space', { project: personal('owner7', 'WRITE'), issues: [bug] })
			.graphql('IssueTypes', typesReply('owner7', 'WRITE'))
			.on('POST', '/repos/acme/web/issues/1/labels', [])
			.on('PATCH', '/repos/acme/web/issues/1', {})
			.graphql('Issue', { node: { ...issue(1), issueType: null, labels: { nodes: [{ name: 'type:story', color: 'x', description: null }] } } });
		const res = await call('/api/items/I_1', { method: 'PATCH', cookie, body: json({ sid, type: 'Story' }) });
		expect(((await res.json()) as { type: string }).type).toBe('Story');
		const rest = gh.calls.filter((c) => c.kind === 'rest') as { method: string; body: unknown }[];
		expect(rest.find((c) => c.method === 'POST')!.body).toEqual({ labels: ['type:story'] });
		expect(rest.find((c) => c.method === 'PATCH')!.body).toEqual({ type: null });
	});

	it('reading prefers a type: label over the native type, and defaults to Task', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const labelled = { ...issue(1), issueType: { name: 'Task' }, labels: { nodes: [{ name: 'type:story', color: 'x', description: null }] } } as unknown as ReturnType<typeof issue>;
		const bare = { ...issue(2), issueType: null };
		mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([labelled, bare as unknown as ReturnType<typeof issue>]));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		const d = (await res.json()) as { items: { type: string }[] };
		expect(d.items.map((i) => i.type)).toEqual(['Story', 'Task']);
	});
});
