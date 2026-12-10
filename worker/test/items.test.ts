import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { reqMarker } from '../src/handlers/items';
import { config, issue, itemsPage, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	return { cookie, sid, userId };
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

	it('GET items does not ask GitHub for issue bodies (covers come from the space settings)', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([{ ...issue(1), body: 'Text\n\n<!-- boardapp:cover color dusk -->' } as ReturnType<typeof issue>]));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		const d = (await res.json()) as { items: Record<string, unknown>[] };
		expect(gh.gqlCalls('Items')[0]!.query).not.toMatch(/\bbody\b/);
		expect(gh.gqlCalls('Space')[0]!.query).not.toMatch(/\bbody\b/);
		// An old body marker is not read.
		expect('cover' in d.items[0]!).toBe(false);
		expect('body' in d.items[0]!).toBe(false);
	});

	it('GET items returns reporter, created and resolved dates, and the viewer\'s watching flag', async () => {
		const { cookie, sid, userId } = await setup();
		const a = { ...issue(1), author: { login: 'bob', avatarUrl: 'https://a/bob' }, createdAt: '2026-12-01T10:00:00Z', closedAt: null };
		const b = { ...issue(2, { state: 'CLOSED' }), author: null, createdAt: '2026-11-01T10:00:00Z', closedAt: '2026-12-02T10:00:00Z' };
		mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('Items', itemsPage([a, b]));
		await env.DB.prepare('insert or ignore into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(userId, sid, 'I_2').run();
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { items: Record<string, unknown>[] };
		expect(d.items[0]).toMatchObject({ key: 'APP-1', author: { login: 'bob', avatarUrl: 'https://a/bob' }, createdAt: '2026-12-01T10:00:00Z', closedAt: null, watching: false });
		expect(d.items[1]).toMatchObject({ key: 'APP-2', author: null, createdAt: '2026-11-01T10:00:00Z', closedAt: '2026-12-02T10:00:00Z', watching: true });
	});

	it('moving to a done-category status closes the issue first, then sets the status', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'CloseAndSet', 'Issue']);
		const both = gh.gqlCalls('CloseAndSet')[0]!;
		// Close first, then the status, in one request.
		expect(both.query.indexOf('closeIssue')).toBeLessThan(both.query.indexOf('updateProjectV2ItemFieldValue'));
		expect(Object.values(both.variables)).toEqual(['I_1', 'COMPLETED', expect.stringMatching(/^PVT_/), 'PVTI_1', 'F_status', { singleSelectOptionId: 'st_done' }]);
		expect(((await res.json()) as { state: string; statusId: string }).statusId).toBe('st_done');
	});

	it('leaving done reopens the issue before setting the status', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_done', state: 'CLOSED' })] })
			.graphql('ReopenAndSet', { state: { issue: { id: 'I_1', state: 'OPEN' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_prog' }) });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'ReopenAndSet', 'Issue']);
	});

	it('REV-13: GET items?ids= reads only those items in one GitHub call and skips ids outside the space', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [issue(2, { statusId: 'st_done' }), null, { ...issue(3), projectItems: { nodes: [] } }] });
		const res = await call(`/api/spaces/${sid}/items?ids=I_2,I_x,I_3`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { items: { id: string; statusId: string }[]; cursor: string | null };
		expect(d.items).toMatchObject([{ id: 'I_2', statusId: 'st_done' }]);
		expect(d.cursor).toBeNull();
		expect(gh.ops()).toEqual(['Space']);
		expect(gh.gqlCalls('Space')[0]!.variables.iids).toEqual(['I_2', 'I_x', 'I_3']);
	});

	it('REV-27: changing the type in label mode adds and removes only type: labels', async () => {
		const { cookie, sid } = await setup();
		const cfg = config();
		cfg.workTypes.mode = 'label';
		const many = { ...issue(1), labels: { nodes: [{ name: 'type:task', color: 'x', description: null }, ...Array.from({ length: 29 }, (_, i) => ({ name: `l${i}`, color: 'x', description: null }))] } };
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [many] })
			.on('DELETE', /^\/repos\/acme\/web\/issues\/1\/labels\//, [])
			.on('POST', '/repos/acme/web/issues/1/labels', [])
			.on('PATCH', '/repos/acme/web/issues/1', {})
			.graphql('Issue', { node: issue(1) });
		const res = await call('/api/items/I_1', { method: 'PATCH', cookie, body: json({ sid, type: 'Bug' }) });
		expect(res.status).toBe(200);
		const rest = gh.calls.filter((c) => c.kind === 'rest') as { method: string; path: string; body: unknown }[];
		expect(rest.map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /repos/acme/web/issues/1/labels/type%3Atask', 'POST /repos/acme/web/issues/1/labels']);
		expect(rest[1]!.body).toEqual({ labels: ['type:bug'] });
	});

	it('saving a body removes an old card cover marker, so nothing stale stays', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.on('GET', '/repos/acme/web/issues/1', { body: 'Old' })
			.on('PATCH', '/repos/acme/web/issues/1', {})
			.graphql('Issue', { node: issue(1) });
		const res = await call('/api/items/I_1', { method: 'PATCH', cookie, body: json({ sid, body: 'New text\n\n<!-- boardapp:cover color dusk -->' }) });
		expect(res.status).toBe(200);
		const patch = gh.calls.find((c) => c.kind === 'rest' && (c as { method: string }).method === 'PATCH') as { body: { body: string } };
		expect(patch.body.body).toBe('New text');
	});

	it('REV-25: label ops past the call budget come back rate_limited instead of failing', async () => {
		const { cookie, sid } = await setup();
		const issues = Array.from({ length: 4 }, (_, i) => issue(i + 1));
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues })
			.on('DELETE', /^\/repos\/acme\/web\/issues\/\d+\/labels\//, [])
			.graphql('IssuesByIds', { nodes: issues });
		const ops = issues.map((i) => ({ op: 'labels', itemId: i.id, remove: Array.from({ length: 10 }, (_, k) => `l${k}`) }));
		const res = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops }) });
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[]; retryAfter?: number };
		expect(d.results.map((r) => r.ok)).toEqual([true, true, true, false]);
		expect(d.results[3]!.error).toBe('rate_limited');
		expect(d.retryAfter).toBeGreaterThan(0);
		expect(gh.calls.filter((c) => c.kind === 'rest')).toHaveLength(30);
		const tooMany = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops: [{ op: 'labels', itemId: 'I_1', remove: Array.from({ length: 11 }, (_, k) => `l${k}`) }] }) });
		expect(tooMany.status).toBe(400);
	});

	it('REV-26: a retried create whose sub-issue link already exists still succeeds', async () => {
		const { cookie, sid } = await setup();
		const rid = crypto.randomUUID();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.on('GET', /^\/repos\/acme\/web\/issues\?/, [{ node_id: 'I_5', number: 5, body: `x\n\n${reqMarker(rid)}` }])
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
			.graphql(
				'CreateItemFields',
				new Response(JSON.stringify({ data: { parent: null }, errors: [{ type: 'UNPROCESSABLE', message: 'Issue may not contain duplicate sub-issues', path: ['parent'] }] }))
			)
			.graphql('Issue', { node: issue(5) });
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', title: 'Child', clientRequestId: rid, parentId: 'I_9' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).not.toContain('POST /repos/acme/web/issues');
	});

	it('REV-18: when the status write fails after the close went through, the issue is reopened', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql(
				'CloseAndSet',
				new Response(JSON.stringify({ data: { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: null }, errors: [{ type: 'INTERNAL', message: 'try again', path: ['set'] }] }))
			)
			.graphql('IssueState', { node: { id: 'I_1', state: 'CLOSED' } })
			.graphql('UndoClose', { undo: { issue: { id: 'I_1', state: 'OPEN' } } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBeGreaterThanOrEqual(400);
		expect(gh.ops()).toEqual(['Space', 'CloseAndSet', 'IssueState', 'UndoClose']);
		expect(Object.values(gh.gqlCalls('UndoClose')[0]!.variables)).toEqual(['I_1']);
	});

	it('re-sets the status once more when a built-in GitHub workflow changed it after the reopen', async () => {
		const { cookie, sid } = await setup();
		// GitHub's "Item reopened" workflow moved the item to In Progress; we asked for To Do.
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_done', state: 'CLOSED' })] })
			.graphql('ReopenAndSet', { state: { issue: { id: 'I_1', state: 'OPEN' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_prog' }) })
			.graphql('ResetStatus', { set: { clientMutationId: null } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_todo' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'ReopenAndSet', 'Issue', 'ResetStatus']);
		expect(Object.values(gh.gqlCalls('ResetStatus')[0]!.variables)).toEqual([expect.stringMatching(/^PVT_/), 'PVTI_1', 'F_status', { singleSelectOptionId: 'st_todo' }]);
		expect(((await res.json()) as { statusId: string }).statusId).toBe('st_todo');
	});

	it('batch closes re-send their status writes after the state changes', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' }), issue(2, { statusId: 'st_todo' })] })
			.graphql('Batch', { c0: {}, o0: {}, o1: {} })
			.graphql('IssueStates', { nodes: [{ id: 'I_1', state: 'CLOSED' }] })
			.graphql('BatchResetStatus', { s0: {} });
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({ sid, ops: [{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_done' } }, { op: 'field', itemId: 'I_2', write: { field: 'priority', value: 'pr_high' } }] })
		});
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'Batch', 'IssueStates', 'BatchResetStatus', 'IssuesByIds']);
		const again = gh.gqlCalls('BatchResetStatus')[0]!;
		expect(again.query).toContain('s0: updateProjectV2ItemFieldValue');
		expect(again.query).not.toMatch(/s1:|closeIssue|reopenIssue/);
	});

	it('stale read: a closed issue read as OPEN still ends OPEN after moving to In Progress', async () => {
		const { cookie, sid } = await setup();
		// GitHub served the pre-close state: the item reads OPEN in Done, but the issue is CLOSED.
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_done' })] })
			.graphql('SetField', {})
			.graphql('Issue', { node: issue(1, { statusId: 'st_prog', state: 'CLOSED' }) })
			.graphql('FixReopen', { state: { issue: { id: 'I_1', state: 'OPEN' } }, set: { clientMutationId: null } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'SetField', 'Issue', 'FixReopen']);
		const fix = gh.gqlCalls('FixReopen')[0]!;
		expect(fix.query.indexOf('reopenIssue')).toBeLessThan(fix.query.indexOf('updateProjectV2ItemFieldValue'));
		expect(Object.values(fix.variables)).toEqual(['I_1', expect.stringMatching(/^PVT_/), 'PVTI_1', 'F_status', { singleSelectOptionId: 'st_prog' }]);
		expect(await res.json()).toMatchObject({ state: 'OPEN', statusId: 'st_prog' });
	});

	it('stale read: an open issue read as CLOSED still ends CLOSED after moving to Done (rank with status too)', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog', state: 'CLOSED' })] })
			.graphql('SetField', {})
			.graphql('Rank', { pos: { items: { nodes: [{ id: 'PVTI_1' }] } } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_done' }) })
			.graphql('FixClose', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } });
		const res = await call('/api/items/I_1/rank', { method: 'POST', cookie, body: json({ sid, afterItemId: null, statusOptionId: 'st_done' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'SetField', 'Rank', 'Issue', 'FixClose']);
		const fix = gh.gqlCalls('FixClose')[0]!;
		expect(fix.query.indexOf('closeIssue')).toBeLessThan(fix.query.indexOf('updateProjectV2ItemFieldValue'));
		expect(fix.variables).toMatchObject({ v0: 'I_1', v1: 'COMPLETED' });
		expect(await res.json()).toMatchObject({ state: 'CLOSED', statusId: 'st_done' });
	});

	it('no second reopen when the read-back already shows OPEN', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_done', state: 'CLOSED' })] })
			.graphql('ReopenAndSet', { state: { issue: { id: 'I_1', state: 'OPEN' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_prog' }) });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_prog' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'ReopenAndSet', 'Issue']);
		expect(gh.calls.filter((c) => c.kind === 'graphql' && c.query.includes('reopenIssue'))).toHaveLength(1);
	});

	it('batch status ops follow the same rule: stale reads are fixed after the read-back, correct ones left alone', async () => {
		const { cookie, sid } = await setup();
		// I_1 reads OPEN but is CLOSED (moving to In Progress); I_2 reads CLOSED but is OPEN (moving to Done);
		// I_3 reads correctly and ends OPEN.
		const gh = mockGitHub()
			.graphql('Space', {
				project: project(),
				issues: [issue(1, { statusId: 'st_done' }), issue(2, { statusId: 'st_prog', state: 'CLOSED' }), issue(3, { statusId: 'st_todo' })]
			})
			.graphql('Batch', { o0: {}, o1: {}, o2: {} })
			.graphql('IssueStates', { nodes: [{ id: 'I_1', state: 'CLOSED' }, { id: 'I_2', state: 'OPEN' }, { id: 'I_3', state: 'OPEN' }] })
			.graphql('BatchResetStatus', {})
			.graphql('IssuesByIds', { nodes: [] });
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({
				sid,
				ops: [
					{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_prog' } },
					{ op: 'field', itemId: 'I_2', write: { field: 'status', value: 'st_done' } },
					{ op: 'field', itemId: 'I_3', write: { field: 'status', value: 'st_prog' } }
				]
			})
		});
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'Batch', 'IssueStates', 'BatchResetStatus', 'IssuesByIds']);
		const batch = gh.gqlCalls('Batch')[0]!.query;
		expect(batch).not.toMatch(/closeIssue|reopenIssue/);
		expect(gh.gqlCalls('IssueStates')[0]!.variables.ids).toEqual(['I_1', 'I_2', 'I_3']);
		const fix = gh.gqlCalls('BatchResetStatus')[0]!.query;
		expect(fix).toContain('c0: reopenIssue');
		expect(fix).toContain('c1: closeIssue');
		expect(fix.indexOf('c0: reopenIssue')).toBeLessThan(fix.indexOf('s0: updateProjectV2ItemFieldValue'));
		expect(fix).toContain('s1: updateProjectV2ItemFieldValue');
		expect(fix).not.toMatch(/c2:|s2:/);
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

	it('GET /items/:iid builds the detail and falls back when the newer fields are refused', async () => {
		const { cookie, sid } = await setup();
		const ref = (n: number) => ({ id: `I_${n}`, number: n, title: `T${n}`, state: 'OPEN', repository: { id: 'R_1', nameWithOwner: 'acme/web' }, issueType: null });
		const base = {
			body: 'Hello\n\n<!-- boardapp:req:abc -->',
			bodyHTML: '<p>Hello</p>',
			createdAt: 't',
			url: 'https://github.com/acme/web/issues/1',
			viewerCanUpdate: true,
			author: { login: 'bob', avatarUrl: null },
			parent: ref(7),
			subIssues: { nodes: [ref(8)] }
		};
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('ItemDetail', new Response(JSON.stringify({ errors: [{ message: "Field 'blockedBy' doesn't exist on type 'Issue'" }] })))
			.graphql('ItemDetailMin', { node: { ...base, timelineItems: { nodes: [{ __typename: 'CrossReferencedEvent', source: { __typename: 'Issue', ...ref(9) } }] } } });
		const res = await call(`/api/items/I_1?sid=${sid}`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as Record<string, unknown>;
		expect(d).toMatchObject({ key: 'APP-1', body: 'Hello', parent: { key: 'APP-7' }, children: [{ key: 'APP-8' }], relatedRefs: [{ key: 'APP-9' }], blockedBy: [], watching: false });
		// The space and the detail are read together; the fallback detail follows the refused one.
		expect([...gh.ops()].sort()).toEqual(['ItemDetail', 'ItemDetailMin', 'Space']);
		expect(gh.ops().indexOf('ItemDetail')).toBeLessThan(gh.ops().indexOf('ItemDetailMin'));
	});

	it('create falls back to a type label when the repo has no such issue type', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.on('GET', /^\/repos\/acme\/web\/issues\?/, [])
			.on('POST', '/repos/acme/web/issues', new Response(JSON.stringify({ message: 'Validation Failed' }), { status: 422 }), { node_id: 'I_5', number: 5, body: '' })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
			.graphql('Issue', { node: issue(5) });
		const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', type: 'Story', title: 'S', clientRequestId: crypto.randomUUID() }) });
		expect(res.status).toBe(200);
		const posts = gh.calls.filter((c) => c.kind === 'rest' && c.method === 'POST') as { body: { type?: string; labels: string[] } }[];
		expect(posts).toHaveLength(2);
		expect(posts[1]!.body.type).toBeUndefined();
		expect(posts[1]!.body.labels).toEqual(['type:story']);
		expect(gh.ops()).not.toContain('CreateItemFields');
	});

	it('create gives an item without a priority the space default, and keeps a chosen one', async () => {
		const { cookie, sid } = await setup();
		const run = async (fields: unknown[]) => {
			const gh = mockGitHub()
				.graphql('Space', { project: project({ config: config({ defaultPriority: 'pr_low' }) }), issues: [] })
				.on('GET', /^\/repos\/acme\/web\/issues\?/, [])
				.on('POST', '/repos/acme/web/issues', { node_id: 'I_5', number: 5, body: '' })
				.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_5' } } })
				.graphql('CreateItemFields', {})
				.graphql('Issue', { node: issue(5) });
			const res = await call(`/api/spaces/${sid}/items`, { method: 'POST', cookie, body: json({ repo: 'R_1', title: 'S', fields, clientRequestId: crypto.randomUUID() }) });
			expect(res.status).toBe(200);
			const q = gh.gqlCalls('CreateItemFields')[0];
			vi.unstubAllGlobals();
			return JSON.stringify(q?.variables ?? {});
		};
		expect(await run([])).toContain('pr_low');
		const chosen = await run([{ field: 'priority', value: 'pr_high' }]);
		expect(chosen).toContain('pr_high');
		expect(chosen).not.toContain('pr_low');
	});

	it('DELETE comment reactions removes the viewer\'s reaction', async () => {
		const { cookie } = await setup();
		const gh = mockGitHub().graphql('Unreact', { removeReaction: { clientMutationId: null } });
		const res = await call('/api/comments/IC_1/reactions?content=HEART', { method: 'DELETE', cookie });
		expect(res.status).toBe(200);
		expect(gh.gqlCalls('Unreact')[0]!.variables).toEqual({ id: 'IC_1', content: 'HEART' });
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
