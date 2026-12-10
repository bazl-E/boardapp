// Bulk move to another space (round 4): the `transfer` batch op.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const OPS_REPO = { id: 'R_ops', name: 'ops', nameWithOwner: 'acme/ops', isPrivate: false, viewerPermission: 'WRITE', owner: { login: 'acme' } };

async function setup(targetPermission = 'WRITE') {
	const { cookie, userId } = await signIn('alice');
	const sid = await seedSpace(userId);
	const toSid = crypto.randomUUID();
	await env.DB.prepare(
		"insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key, created_by) values (?1, ?2, 'acme', 'Organization', ?3, 'OPS', ?4)"
	)
		.bind(toSid, 'PVT_ops_' + toSid, Math.floor(Math.random() * 1e6), userId)
		.run();
	await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_ops', 'acme/ops')").bind(toSid).run();
	const target = { ...project(), id: 'PVT_ops', repositories: { nodes: [{ ...OPS_REPO, viewerPermission: targetPermission }] } };
	return { cookie, sid, toSid, target };
}

describe('batch transfer', () => {
	it('transfers the issue, adds it to the target Project and removes it from this one', async () => {
		const { cookie, sid, toSid, target } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1), issue(2)] }, { project: target, issues: [] })
			.graphql('Transfer', { transferIssue: { issue: { id: 'I_new1' } } }, { transferIssue: { issue: { id: 'I_new2' } } })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_x' } } })
			.graphql('RemoveFromProject', { deleteProjectV2Item: { deletedItemId: 'PVTI_1' } });
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({ sid, ops: [1, 2].map((n) => ({ op: 'transfer', itemId: `I_${n}`, toSid, repoId: 'R_ops' })) })
		});
		expect(res.status).toBe(200);
		const d = (await res.json()) as { results: { ok: boolean; item?: unknown }[] };
		expect(d.results).toEqual([{ ok: true }, { ok: true }]);
		// The target space is read once for both ops.
		expect(gh.gqlCalls('Space')).toHaveLength(2);
		expect(gh.gqlCalls('Transfer').map((c) => c.variables)).toEqual([
			{ id: 'I_1', repo: 'R_ops' },
			{ id: 'I_2', repo: 'R_ops' }
		]);
		expect(gh.gqlCalls('AddToProject').map((c) => c.variables)).toEqual([
			{ pid: 'PVT_ops', cid: 'I_new1' },
			{ pid: 'PVT_ops', cid: 'I_new2' }
		]);
		expect(gh.gqlCalls('RemoveFromProject')[0]!.variables).toEqual({ pid: 'PVT_p1', item: 'PVTI_1' });
		// No read-back of moved items: they are no longer in this space.
		expect(gh.ops()).not.toContain('IssuesByIds');
	});

	it('single-item move maps the status (closing for a done status) and the work type in the target space', async () => {
		const { cookie, sid, toSid, target } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] }, { project: target, issues: [] })
			.graphql('Transfer', { transferIssue: { issue: { id: 'I_new1', number: 41 } } })
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_new' } } })
			.graphql('RemoveFromProject', { deleteProjectV2Item: { deletedItemId: 'PVTI_1' } })
			.graphql('MoveStatus', {})
			.on('PATCH', '/repos/acme/ops/issues/41', {})
			.on('POST', '/repos/acme/ops/labels', {})
			.on('POST', '/repos/acme/ops/issues/41/labels', [])
			.on('GET', /^\/repos\/acme\/ops\/(issue-types|labels)/, []);
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({ sid, ops: [{ op: 'transfer', itemId: 'I_1', toSid, repoId: 'R_ops', statusId: 'st_done', type: 'Bug' }] })
		});
		expect(((await res.json()) as { results: { ok: boolean }[] }).results).toEqual([{ ok: true }]);
		const st = gh.gqlCalls('MoveStatus')[0]!;
		expect(st.query).toContain('updateProjectV2ItemFieldValue');
		expect(st.query).toContain('closeIssue');
		expect(Object.values(st.variables)).toContain('PVTI_new');
		// The type is written on the moved issue (by its new number), as a native type or a type label.
		expect(gh.calls.some((c) => c.kind === 'rest' && c.path.startsWith('/repos/acme/ops/issues/41'))).toBe(true);
	});

	it('refuses a status that the target space does not have', async () => {
		const { cookie, sid, toSid, target } = await setup();
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [issue(1)] }, { project: target, issues: [] });
		const res = await call('/api/batch', { method: 'POST', cookie, body: json({ sid, ops: [{ op: 'transfer', itemId: 'I_1', toSid, repoId: 'R_ops', statusId: 'st_nope' }] }) });
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[] };
		expect(d.results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/No such status in OPS/) });
		expect(gh.ops()).not.toContain('Transfer');
	});

	it('refuses a target repo outside the target space, a read-only target, and the same space', async () => {
		const { cookie, sid, toSid, target } = await setup('READ');
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [issue(1), issue(2), issue(3)] }, { project: target, issues: [] });
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({
				sid,
				ops: [
					{ op: 'transfer', itemId: 'I_1', toSid, repoId: 'R_1' },
					{ op: 'transfer', itemId: 'I_2', toSid, repoId: 'R_ops' },
					{ op: 'transfer', itemId: 'I_3', toSid: sid, repoId: 'R_1' }
				]
			})
		});
		const d = (await res.json()) as { results: { ok: boolean; error?: string }[] };
		expect(d.results.map((r) => r.ok)).toEqual([false, false, false]);
		expect(d.results[0]!.error).toMatch(/not linked/);
		expect(d.results[1]!.error).toMatch(/cannot add items to OPS/);
		expect(d.results[2]!.error).toMatch(/another space/);
		expect(gh.ops()).not.toContain('Transfer');
	});
});
