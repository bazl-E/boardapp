import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const restricted = config({ workflow: { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: [] } });

async function setup() {
	const { cookie, userId } = await signIn('alice');
	const sid = await seedSpace(userId);
	return { cookie, sid };
}

describe('workflow enforcement', () => {
	it('PATCH fields refuses a move the restricted workflow does not allow, with no GitHub write', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub().graphql('Space', { project: project({ config: restricted }), issues: [issue(1, { statusId: 'st_todo' })] });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(409);
		const e = (await res.json()) as { error: { code: string; message: string; details: { allowed: string[] } } };
		expect(e.error.code).toBe('workflow_blocked');
		expect(e.error.message).toContain('does not allow moving');
		expect(e.error.details.allowed.sort()).toEqual(['st_prog', 'st_todo']);
		expect(gh.ops()).toEqual(['Space']);
	});

	it('rank with a status is refused the same way', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('Space', { project: project({ config: restricted }), issues: [issue(1, { statusId: 'st_todo' })] });
		const res = await call('/api/items/I_1/rank', { method: 'POST', cookie, body: json({ sid, afterItemId: null, statusOptionId: 'st_done' }) });
		expect(res.status).toBe(409);
	});

	it('a per-work-type free workflow lets that type move anywhere', async () => {
		const { cookie, sid } = await setup();
		const cfg = { ...restricted, workflow: { ...restricted.workflow, byType: { task: { mode: 'free' as const, transitions: [], global: [] } } } };
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } });
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(200);
		expect(gh.ops()).toContain('CloseAndSet');
	});

	it('batch reports a blocked move as a failed op', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('Space', { project: project({ config: restricted }), issues: [issue(1, { statusId: 'st_todo' })] });
		const res = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops: [{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_done' } }] }) });
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[] };
		expect(d.results[0]).toMatchObject({ ok: false });
		expect(d.results[0]!.error).toContain('does not allow moving');
	});
});
