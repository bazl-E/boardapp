// Bulk merge (live recon row 110): POST /spaces/:sid/merge, run step by step with the GitHub mock.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issue, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GitHubMock, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const ref = (n: number) => ({ id: `I_${n}`, number: n, title: `Issue ${n}`, state: 'OPEN', repository: { id: REPO.id, nameWithOwner: REPO.nameWithOwner }, issueType: null });
const user = (login: string) => ({ id: 'U_' + login, login, name: null, avatarUrl: null });
const label = (name: string) => ({ name, color: 'ededed', description: null });

function node(n: number, o: Partial<{ body: string; parent: string; children: number[]; blockedBy: number[]; blocking: number[]; mentions: number[] }> = {}) {
	return {
		id: `I_${n}`,
		body: o.body ?? '',
		url: `https://github.com/acme/web/issues/${n}`,
		parent: o.parent ? { id: o.parent } : null,
		subIssues: { nodes: (o.children ?? []).map(ref) },
		blockedBy: { nodes: (o.blockedBy ?? []).map(ref) },
		blocking: { nodes: (o.blocking ?? []).map(ref) },
		timelineItems: { nodes: (o.mentions ?? []).map((m) => ({ __typename: 'CrossReferencedEvent', source: { __typename: 'Issue', ...ref(m) } })) }
	};
}

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	return { cookie, sid: await seedSpace(userId) };
}

/** Space with the kept item 1 (label "ui", alice) and merged items 2 and 3. */
function issues() {
	const one = { ...issue(1), labels: { nodes: [label('ui')] }, assignees: { nodes: [user('alice')] } };
	const two = { ...issue(2), labels: { nodes: [label('ui'), label('backend'), label('type:Bug')] }, assignees: { nodes: [user('bob')] } };
	const three = { ...issue(3), labels: { nodes: [label('perf')] }, assignees: { nodes: [user('alice'), user('cara')] } };
	return [one, two, three];
}

const REL = (kind: string, id: string, key: string) => `<!-- boardapp:links -->\n<!-- boardapp:rel ${kind} ${id} ${key} -->\n<!-- /boardapp:links -->`;

function mock(readNodes = [node(1, { body: 'Keep text', blockedBy: [9] }), node(2, { body: `Second text\n\n${REL('clones', 'I_8', 'APP-8')}`, children: [5, 6], blockedBy: [9, 10], blocking: [11], mentions: [12, 1] }), node(3, { body: '' })]): GitHubMock {
	return mockGitHub()
		.graphql('Space', { project: project(), issues: issues() })
		.graphql('MergeRead', { nodes: readNodes })
		.graphql('MergeBodies', { nodes: [{ id: 'I_8', body: REL('is cloned by', 'I_2', 'APP-2') }] })
		.graphql('MergeKeep', { m0: { clientMutationId: null } })
		.graphql('MergeItem', {})
		.graphql('MergeRelates', {})
		.graphql('MergeSummary', {})
		.graphql('Issue', { node: issues()[0] })
		.graphql('IssuesByIds', { nodes: [issues()[0]] })
		.on('POST', '/repos/acme/web/issues/1/labels', [])
		.on('POST', '/repos/acme/web/issues/1/assignees', {});
}

const merge = (cookie: string, sid: string, body: Record<string, unknown>) =>
	call(`/api/spaces/${sid}/merge`, { method: 'POST', cookie, body: json({ keepId: 'I_1', mergeIds: ['I_2', 'I_3'], ...body }) });

/** GitHub calls made by one request (the mock records them all; slice from `from`). */
const since = (gh: GitHubMock, from: number) => gh.calls.slice(from);

describe('bulk merge', () => {
	it('a dry run returns the plan and changes nothing', async () => {
		const { cookie, sid } = await setup();
		const gh = mock();
		const res = await merge(cookie, sid, { dryRun: true });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { plan: any; steps: number; next: number };
		expect(d.steps).toBe(4);
		expect(d.next).toBe(0);
		expect(d.plan.keep.key).toBe('APP-1');
		// type: labels stay the kept item's own; labels and people it has already are not added twice.
		expect(d.plan.labels).toEqual(['backend', 'perf']);
		expect(d.plan.assignees).toEqual(['bob', 'cara']);
		const two = d.plan.items[0];
		expect(two.children.map((r: { key: string }) => r.key)).toEqual(['APP-5', 'APP-6']);
		expect(two.blockedBy.map((r: { key: string }) => r.key)).toEqual(['APP-9', 'APP-10']);
		expect(two.blocking.map((r: { key: string }) => r.key)).toEqual(['APP-11']);
		// A mention of the kept item itself is not a link to move.
		expect(two.relates.map((r: { key: string }) => r.key)).toEqual(['APP-12']);
		expect(two.rels).toEqual([{ kind: 'clones', id: 'I_8', key: 'APP-8' }]);
		expect(gh.ops()).toEqual(['Space', 'MergeRead']);
	});

	it('runs every step: kept item updated, links moved, others closed as duplicates, one summary comment', async () => {
		const { cookie, sid } = await setup();
		const gh = mock();

		// Step 0: the kept item.
		let r = await merge(cookie, sid, { step: 0 });
		expect(r.status).toBe(200);
		let d = (await r.json()) as { next: number | null; item?: { id: string } };
		expect(d.next).toBe(1);
		expect(d.item?.id).toBe('I_1');
		const keep = gh.gqlCalls('MergeKeep')[0]!;
		const body = Object.values(keep.variables).find((v) => typeof v === 'string' && v.startsWith('Keep text')) as string;
		expect(body).toContain('### Merged from APP-2: Issue 2\n\nSecond text');
		expect(body).toContain('### Merged from APP-3: Issue 3\n\n_No description._');
		expect(body).toContain('<!-- boardapp:rel clones I_8 APP-8 -->');
		const rest = gh.calls.filter((c) => c.kind === 'rest');
		expect(rest.map((c) => [c.kind === 'rest' && c.path, c.kind === 'rest' && c.body])).toEqual([
			['/repos/acme/web/issues/1/labels', { labels: ['backend', 'perf'] }],
			['/repos/acme/web/issues/1/assignees', { assignees: ['bob', 'cara'] }]
		]);

		// Step 1: item 2.
		r = await merge(cookie, sid, { step: 1 });
		d = (await r.json()) as { next: number | null };
		expect(d.next).toBe(2);
		const item = gh.gqlCalls('MergeItem')[0]!;
		const q = item.query;
		expect(q.match(/addSubIssue\(/g)).toHaveLength(2);
		expect(q).toContain('replaceParent: true');
		// Blocked by 9 and 10: both removed from item 2; only 10 is added to the kept item (it already has 9).
		expect(q.match(/removeBlockedBy\(/g)).toHaveLength(3);
		expect(q.match(/addBlockedBy\(/g)).toHaveLength(2);
		expect(q).toContain('stateReason');
		expect(q).toContain('duplicateIssueId');
		expect(Object.values(item.variables)).toContain('DUPLICATE');
		expect(JSON.stringify(item.variables)).toContain('"singleSelectOptionId":"st_done"');
		const vars = Object.values(item.variables).filter((v): v is string => typeof v === 'string');
		expect(vars.some((v) => v.startsWith('Closed as a duplicate of APP-1 (https://github.com/acme/web/issues/1)'))).toBe(true);
		// The clone's other side now points at the kept item; item 2 drops the marker.
		expect(vars).toContain('<!-- boardapp:links -->\n<!-- boardapp:rel is cloned by I_1 APP-1 -->\n<!-- /boardapp:links -->');
		expect(vars).toContain('Second text');
		expect(gh.gqlCalls('MergeRelates')[0]!.variables).toEqual({ v0: 'I_1', v1: 'I_12' });

		// Step 2: item 3 has nothing to move: only the comment and the close.
		r = await merge(cookie, sid, { step: 2 });
		expect(((await r.json()) as { next: number | null }).next).toBe(3);
		const q3 = gh.gqlCalls('MergeItem')[1]!.query;
		expect(q3).not.toContain('addSubIssue');
		expect(q3).toContain('addComment');
		expect(q3).toContain('closeIssue');

		// Step 3: one summary comment on the kept item; then the merge is complete.
		r = await merge(cookie, sid, { step: 3 });
		d = (await r.json()) as { next: number | null };
		expect(d.next).toBeNull();
		const sum = gh.gqlCalls('MergeSummary')[0]!.variables;
		expect(sum.v0).toBe('I_1');
		expect(String(sum.v1)).toMatch(/^Merged 2 items into this one:\n\n- APP-2 \(https:\/\/github.com\/acme\/web\/issues\/2\): Issue 2\n- APP-3/);

		// No step past the end.
		expect((await merge(cookie, sid, { step: 4 })).status).toBe(400);
	});

	it('needs write access to the space, items in the space, and another item to merge', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('Space', { project: { ...project(), viewerCanUpdate: false }, issues: issues() });
		const res = await merge(cookie, sid, { step: 0 });
		expect(res.status).toBe(403);

		const gh = mockGitHub().graphql('Space', { project: project(), issues: [issues()[0], null, issues()[2]] });
		expect((await merge(cookie, sid, { step: 0 })).status).toBe(404);
		expect(gh.ops()).toEqual(['Space']);

		const r2 = await call(`/api/spaces/${sid}/merge`, { method: 'POST', cookie, body: json({ keepId: 'I_1', mergeIds: ['I_1'] }) });
		expect(r2.status).toBe(400);
		// The bulk merge is a change: the X-Boardapp header is required.
		const r3 = await call(`/api/spaces/${sid}/merge`, { method: 'POST', cookie, csrf: false, body: json({ keepId: 'I_1', mergeIds: ['I_2'] }) });
		expect(r3.status).toBe(403);
	});

	it('stays under 50 GitHub subrequests per request, even for an item with 100 sub-items and 100 dependencies', async () => {
		const { cookie, sid } = await setup();
		const big = node(2, {
			body: `Text\n\n<!-- boardapp:links -->\n${Array.from({ length: 20 }, (_, i) => `<!-- boardapp:rel causes I_${300 + i} APP-${300 + i} -->`).join('\n')}\n<!-- /boardapp:links -->`,
			children: Array.from({ length: 100 }, (_, i) => 100 + i),
			blockedBy: Array.from({ length: 50 }, (_, i) => 200 + i),
			blocking: Array.from({ length: 50 }, (_, i) => 250 + i),
			mentions: Array.from({ length: 100 }, (_, i) => 400 + i)
		});
		const gh = mock([node(1), big, node(3)]).graphql('MergeBodies', {
			nodes: Array.from({ length: 20 }, (_, i) => ({ id: `I_${300 + i}`, body: REL('is caused by', 'I_2', 'APP-2') }))
		});
		for (const step of [0, 1, 2, 3]) {
			const from = gh.calls.length;
			const res = await merge(cookie, sid, { step });
			expect(res.status).toBe(200);
			const n = since(gh, from).length;
			expect(n, `step ${step} made ${n} GitHub calls`).toBeLessThanOrEqual(50);
		}
		// Every change of item 2 was sent: 100 moves, 100 + 100 dependency changes, 20 + 1 bodies, comment, close, status.
		const sent = gh.gqlCalls('MergeItem').slice(0, -1).reduce((a: number, c: GqlCall) => a + (c.query.match(/\bm\d+:/g)?.length ?? 0), 0);
		expect(sent).toBe(100 + 200 + 21 + 3);
		expect(gh.gqlCalls('MergeItem').every((c) => (c.query.match(/\bm\d+:/g)?.length ?? 0) <= 40)).toBe(true);
	});
});
