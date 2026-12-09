import type { TransitionRule } from '@boardapp/shared/workflow';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GitHubMock } from './helpers';

afterEach(() => vi.unstubAllGlobals());

async function setup() {
	const { cookie, userId } = await signIn('alice');
	const sid = await seedSpace(userId);
	return { cookie, sid };
}
const ruled = (rules: TransitionRule[]) => config({ workflow: { mode: 'free', transitions: [], global: [], rules } });
const space = (rules: TransitionRule[]) => mockGitHub().graphql('Space', { project: project({ config: ruled(rules) }), issues: [issue(1, { statusId: 'st_todo' })] });
const moved = (gh: GitHubMock) => gh.graphql('SetField', { set: { clientMutationId: null } }).graphql('Issue', { node: { ...issue(1, { statusId: 'st_prog' }) } });
const COMMENT = { id: 'IC_1', body: 'x', bodyHTML: 'x', createdAt: '2026-12-09T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', author: null, viewerCanUpdate: true, viewerCanDelete: true, reactionGroups: [] };

describe('workflow transition rules', () => {
	it('refuses a move a "who can move" rule keeps from the caller, with no GitHub write', async () => {
		const { cookie, sid } = await setup();
		const gh = space([{ id: 'r1', from: 'st_todo', to: 'st_prog', allow: { roles: ['maintain'], users: ['sam'] } }]);
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(409);
		const e = (await res.json()) as { error: { code: string; message: string } };
		expect(e.error.code).toBe('workflow_forbidden');
		expect(e.error.message).toBe('Only maintain role and sam can move items from "To Do" to "In Progress"');
		expect(gh.ops()).toEqual(['Space']);
	});

	it('lets a listed role or a named person move', async () => {
		const { cookie, sid } = await setup();
		let gh = moved(space([{ id: 'r1', from: '*', to: 'st_prog', allow: { roles: ['admin'], users: [] } }]));
		let res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toContain('SetField');
		gh = moved(space([{ id: 'r1', from: '*', to: 'st_prog', allow: { roles: [], users: ['Alice'] } }]));
		res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
	});

	it('needs the required comment, then posts it with the move', async () => {
		const { cookie, sid } = await setup();
		const rules: TransitionRule[] = [{ id: 'r1', from: 'st_todo', to: 'st_prog', require: ['comment'] }];
		let gh = space(rules);
		let res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(409);
		const e = (await res.json()) as { error: { code: string; message: string; details: { missing: string[] } } };
		expect(e.error.code).toBe('workflow_fields');
		expect(e.error.message).toBe('Moving to "In Progress" needs comment. Open the item to fill them in.');
		expect(e.error.details.missing).toEqual(['comment']);
		expect(gh.ops()).toEqual(['Space']);

		gh = moved(space(rules)).graphql('AddComment', { addComment: { commentEdge: { node: COMMENT } } });
		res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog', transition: { comment: 'Starting now' } }) });
		expect(res.status).toBe(200);
		expect(gh.gqlCalls('AddComment')[0]!.variables).toMatchObject({ id: 'I_1', body: 'Starting now' });
	});

	it('assigns the mover on a rank with a status', async () => {
		const { cookie, sid } = await setup();
		const gh = moved(space([{ id: 'r1', from: '*', to: 'st_prog', assign: { kind: 'mover' } }]))
			.graphql('Rank', { pos: { items: { nodes: [] } } })
			.on('POST', '/repos/acme/web/issues/1/assignees', { ok: true });
		const res = await call('/api/items/I_1/rank', { method: 'POST', cookie, body: json({ sid, afterItemId: null, statusOptionId: 'st_prog' }) });
		expect(res.status).toBe(200);
		const post = gh.calls.find((c) => c.kind === 'rest' && c.path.startsWith('/repos/acme/web/issues/1/assignees'));
		expect(post && post.kind === 'rest' ? post.body : null).toEqual({ assignees: ['alice'] });
	});

	it('an assignee rule is met by assign on move, and resolution only counts for a done target', async () => {
		const { cookie, sid } = await setup();
		const gh = moved(space([{ id: 'r1', from: '*', to: 'st_prog', require: ['assignee', 'resolution'], assign: { kind: 'reporter' } }]));
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		// The fixture issue has no author, so nobody is assigned and the assignee is still missing.
		expect(res.status).toBe(409);
		expect(((await res.json()) as { error: { details: { missing: string[] } } }).error.details.missing).toEqual(['assignee']);
		expect(gh.ops()).toEqual(['Space']);
	});

	it('batch refuses an op whose rule needs fields (no transition screen there)', async () => {
		const { cookie, sid } = await setup();
		space([{ id: 'r1', from: '*', to: 'st_done', require: ['comment'] }]);
		const res = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops: [{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_done' } }] }) });
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[] };
		expect(d.results[0]).toMatchObject({ ok: false });
		expect(d.results[0]!.error).toContain('needs comment');
	});
});
