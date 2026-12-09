import { afterEach, describe, expect, it, vi } from 'vitest';
import { reqMarker } from '../src/handlers/items';
import { issue, itemsPage, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	return { cookie, sid };
}

describe('items', () => {
	it('GET items maps field values, keys and positions, and passes the cursor on', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1, { statusId: 'st_prog', sprintId: 'it1' }), issue(2)], 'CUR2'), itemsPage([issue(3, { statusId: 'st_done' })]));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { items: { key: string; statusId: string | null; sprintId: string | null; position: number; type: string }[]; cursor: string | null };
		expect(d.items.map((i) => i.key)).toEqual(['APP-1', 'APP-2', 'APP-3']);
		expect(d.items[0]).toMatchObject({ statusId: 'st_prog', sprintId: 'it1', position: 0, type: 'Task' });
		expect(d.items[2]!.position).toBe(2);
		expect(d.cursor).toBeNull();
		expect(gh.gqlCalls('Items')[1]!.variables.after).toBe('CUR2');
	});

	it('moving to a done-category status closes the issue first, then sets the status', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('CloseIssue', { close: { issue: { id: 'I_1', state: 'CLOSED' } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'CloseIssue', 'SetField', 'Issue']);
		const close = gh.gqlCalls('CloseIssue')[0]!;
		expect(Object.values(close.variables)).toEqual(['I_1', 'COMPLETED']);
		const set = gh.gqlCalls('SetField')[0]!;
		expect(set.query).toContain('updateProjectV2ItemFieldValue');
		expect(Object.values(set.variables)).toEqual([expect.stringMatching(/^PVT_/), 'PVTI_1', 'F_status', { singleSelectOptionId: 'st_done' }]);
		expect(((await res.json()) as { state: string; statusId: string }).statusId).toBe('st_done');
	});

	it('leaving done reopens the issue before setting the status', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_done', state: 'CLOSED' })] })
			.graphql('ReopenIssue', { reopen: { issue: { id: 'I_1', state: 'OPEN' } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_prog' }) });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'ReopenIssue', 'SetField', 'Issue']);
	});

	it('a non-status field or a move inside open statuses does not close or reopen', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('SetField', {})
			.graphql('Issue', { node: issue(1) });
		await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'points', value: null }) });
		expect(gh.ops()).toEqual(['Space', 'SetField', 'Issue', 'Space', 'SetField', 'Issue']);
		expect(gh.gqlCalls('SetField')[1]!.query).toContain('clearProjectV2ItemFieldValue');
	});

	it('create item adds the hidden clientRequestId marker, and a retry reuses the first issue', async () => {
		const { cookie, sid } = await setup();
		const rid = crypto.randomUUID();
		let created: { body: string } | null = null;
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.on('GET', /^\/repos\/acme\/web\/issues\?creator=alice/, () => (created ? [{ node_id: 'I_9', number: 9, body: created.body }] : []))
			.on('POST', '/repos/acme/web/issues', (c) => {
				created = (c as { body: { body: string } }).body;
				return { node_id: 'I_9', number: 9, body: created.body };
			})
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_9' } } })
			.graphql('CreateItemFields', {})
			.graphql('Issue', { node: issue(9, { statusId: 'st_todo' }) });
		const body = json({ repo: 'R_1', type: 'Bug', title: 'Broken', body: 'Steps', fields: [{ field: 'status', value: 'st_todo' }], parentId: 'I_1', clientRequestId: rid });
		const r1 = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body });
		expect(r1.status).toBe(200);
		expect(created!.body).toContain(reqMarker(rid));
		expect((gh.calls.find((c) => c.kind === 'rest' && c.method === 'POST') as { body: { type: string } }).body.type).toBe('Bug');
		const fields = gh.gqlCalls('CreateItemFields')[0]!;
		expect(fields.query).toContain('addSubIssue');
		const r2 = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body });
		expect(r2.status).toBe(200);
		expect(gh.calls.filter((c) => c.kind === 'rest' && c.method === 'POST')).toHaveLength(1);
		expect(((await r2.json()) as { key: string }).key).toBe('APP-9');
	});

	it('comments: create returns the new comment', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub().graphql('AddComment', {
			addComment: {
				commentEdge: {
					node: {
						id: 'IC_1',
						body: 'Hi',
						bodyHTML: '<p>Hi</p>',
						createdAt: 't',
						updatedAt: 't',
						viewerCanUpdate: true,
						viewerCanDelete: true,
						author: { login: 'alice', avatarUrl: null },
						reactionGroups: [{ content: 'HEART', reactors: { totalCount: 2 } }]
					}
				}
			}
		});
		const res = await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'Hi' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'IC_1', bodyHTML: '<p>Hi</p>', reactions: { HEART: 2 } });
		expect(gh.gqlCalls('AddComment')[0]!.variables).toEqual({ id: 'I_1', body: 'Hi' });
	});

	it('batch: one aliased mutation, close before set for done, partial errors per op', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' }), issue(2, { statusId: 'st_todo' })] })
			.graphql('Batch', new Response(JSON.stringify({ data: { c0: {}, o0: {}, o1: null }, errors: [{ path: ['o1'], message: 'bad' }] })));
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({
				sid,
				ops: [
					{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_done' } },
					{ op: 'rank', itemId: 'I_2', afterItemId: 'I_1' }
				]
			})
		});
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[] };
		expect(d.results).toEqual([{ ok: true }, { ok: false, error: 'bad' }]);
		const q = (gh.gqlCalls('Batch')[0] as GqlCall).query;
		expect(q.indexOf('c0: closeIssue')).toBeLessThan(q.indexOf('o0: updateProjectV2ItemFieldValue'));
		expect(q).toContain('o1: updateProjectV2ItemPosition');
	});

	it('batch: a secondary rate limit returns retryAfter', async () => {
		const { cookie, sid } = await setup();
		mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('Batch', new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), { status: 403, headers: { 'retry-after': '30' } }));
		const res = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops: [{ op: 'field', itemId: 'I_1', write: { field: 'points', value: 3 } }] }) });
		const d = (await res.json()) as { results: { ok: boolean }[]; retryAfter: number };
		expect(d.retryAfter).toBe(30);
		expect(d.results[0]!.ok).toBe(false);
	});
});
