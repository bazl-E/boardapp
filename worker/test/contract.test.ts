import { afterEach, describe, expect, it, vi } from 'vitest';
import { LABEL_PALETTE, pickLabelColor } from '../src/handlers/spaces';
import { positionFrom } from '../src/handlers/items';
import { env } from 'cloudflare:test';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

/** Contract requests from app/CONTRACT-REQUESTS.md (feature worker, 2026-12-09). */

afterEach(() => vi.unstubAllGlobals());

async function setup(login = 'alice') {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	return { cookie, sid };
}

const detail = {
	body: 'Body',
	bodyHTML: '<p>Body</p>',
	createdAt: '2026-12-01T00:00:00Z',
	url: 'https://github.com/acme/web/issues/7',
	viewerCanUpdate: true,
	author: { login: 'alice', avatarUrl: null },
	parent: null,
	subIssues: { nodes: [] },
	blockedBy: { nodes: [] },
	blocking: { nodes: [] },
	timelineItems: { nodes: [] }
};

describe('contract requests', () => {
	it('GET item by number resolves the issue in the default repo and returns the detail', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_7' } } })
			.graphql('Space', { project: project(), issues: [issue(7)] })
			.graphql('ItemDetail', { node: detail });
		const res = await call(`/api/spaces/${sid}/items/by-number/7`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { id: string; key: string; body: string };
		expect(d).toMatchObject({ id: 'I_7', key: 'APP-7', body: 'Body' });
		expect(gh.gqlCalls('IssueIdByNumber')[0]!.variables).toEqual({ owner: 'acme', name: 'web', n: 7 });
	});

	it('GET item by number in a two-repo space picks the default repo, reading the space once (slow on real GitHub)', async () => {
		const { cookie, sid } = await setup();
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_2', 'acme/docs')").bind(sid).run();
		const docs7 = { ...issue(7), id: 'I_7d', repository: { id: 'R_2', name: 'docs', nameWithOwner: 'acme/docs' } };
		const gh = mockGitHub()
			.graphql('IssueIdByNumber', (c) => ({ repository: { issue: { id: (c as GqlCall).variables.name === 'docs' ? 'I_7d' : 'I_7' } } }))
			// Like GitHub: the issues come back in the order of the ids asked for.
			.graphql('Space', (c) => ({ project: project({ config: config({ defaultRepo: 'R_2' }) }), issues: ((c as GqlCall).variables.iids as string[]).map((id) => (id === 'I_7d' ? docs7 : issue(7))) }))
			.graphql('ItemDetail', { node: detail });
		const res = await call(`/api/spaces/${sid}/items/by-number/7`, { cookie });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { id: string; key: string }).id).toBe('I_7d');
		expect(gh.gqlCalls('IssueIdByNumber').map((x) => x.variables.name).sort()).toEqual(['docs', 'web']);
		expect(gh.gqlCalls('Space')).toHaveLength(1);
		// With the repo named, only that repo is asked.
		vi.unstubAllGlobals();
		const gh2 = mockGitHub()
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_7' } } })
			.graphql('Space', { project: project(), issues: [issue(7)] })
			.graphql('ItemDetail', { node: detail });
		expect((await call(`/api/spaces/${sid}/items/by-number/7?repo=web`, { cookie })).status).toBe(200);
		expect(gh2.gqlCalls('IssueIdByNumber').map((x) => x.variables.name)).toEqual(['web']);
	});

	it('GET item by number: unknown repo or missing issue is a 404', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('IssueIdByNumber', { repository: { issue: null } });
		expect((await call(`/api/spaces/${sid}/items/by-number/9?repo=nope`, { cookie })).status).toBe(404);
		expect((await call(`/api/spaces/${sid}/items/by-number/9?repo=web`, { cookie })).status).toBe(404);
	});

	it('rank returns the position GitHub reports in the new order', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1), issue(2)] })
			.graphql('Rank', { pos: { clientMutationId: null, items: { nodes: [{ id: 'PVTI_2' }, { id: 'PVTI_1' }] } } })
			.graphql('Issue', { node: issue(1) });
		const res = await call('/api/items/I_1/rank', { method: 'POST', cookie, body: json({ sid, afterItemId: 'I_2' }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { position: number }).position).toBe(1);
		expect(gh.gqlCalls('Rank')[0]!.query).toContain('items(first: 100)');
	});

	it('positionFrom is -1 when the item is not in the returned page', () => {
		expect(positionFrom({ items: { nodes: [{ id: 'A' }] } }, 'B')).toBe(-1);
		expect(positionFrom(null, 'B')).toBe(-1);
		expect(positionFrom({ items: { nodes: [{ id: 'A' }, { id: 'B' }] } }, 'B')).toBe(1);
	});

	it('batch results carry the changed items', async () => {
		const { cookie, sid } = await setup();
		mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' }), issue(2)] })
			.graphql('Batch', { o0: {}, o1: {} })
			.graphql('IssuesByIds', { nodes: [issue(1, { statusId: 'st_prog' }), issue(2)] });
		const res = await call('/api/batch', {
			method: 'POST',
			cookie,
			body: json({
				sid,
				ops: [
					{ op: 'field', itemId: 'I_1', write: { field: 'status', value: 'st_prog' } },
					{ op: 'field', itemId: 'I_2', write: { field: 'points', value: 3 } }
				]
			})
		});
		const d = (await res.json()) as { results: { ok: boolean; item?: { id: string; statusId: string | null } }[] };
		expect(d.results.map((r) => r.ok)).toEqual([true, true]);
		expect(d.results[0]!.item).toMatchObject({ id: 'I_1', statusId: 'st_prog' });
		expect(d.results[1]!.item).toMatchObject({ id: 'I_2' });
	});

	it('members: assignable people first, mention-only people flagged', async () => {
		const { cookie, sid } = await setup();
		mockGitHub().graphql('Members', {
			repository: {
				assignableUsers: { nodes: [{ id: 'U1', login: 'alice', name: null, avatarUrl: 'a' }] },
				mentionableUsers: { nodes: [{ id: 'U1', login: 'alice', name: null, avatarUrl: 'a' }, { id: 'U2', login: 'bob', name: null, avatarUrl: 'b' }] }
			}
		});
		const res = await call(`/api/spaces/${sid}/members`, { cookie });
		const d = (await res.json()) as { users: { login: string; assignable: boolean }[] };
		expect(d.users).toEqual([expect.objectContaining({ login: 'alice', assignable: true }), expect.objectContaining({ login: 'bob', assignable: false })]);
	});

	it('label create without a colour gets an unused palette colour', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.on('GET', '/repos/acme/web/labels', [{ name: 'bug', color: LABEL_PALETTE[0], description: null }])
			.on('POST', '/repos/acme/web/labels', { name: 'x', color: 'x' });
		const res = await call(`/api/spaces/${sid}/labels`, { method: 'PUT', cookie, body: json({ ops: [{ op: 'create', name: 'frontend' }] }) });
		expect(res.status).toBe(200);
		const post = gh.calls.find((c) => c.kind === 'rest' && c.method === 'POST')!;
		const color = (post as { body: { color: string } }).body.color;
		expect(LABEL_PALETTE).toContain(color);
		expect(color).not.toBe(LABEL_PALETTE[0]);
	});

	it('pickLabelColor is stable per name and skips used colours', () => {
		const a = pickLabelColor('frontend', new Set());
		expect(pickLabelColor('frontend', new Set())).toBe(a);
		expect(pickLabelColor('frontend', new Set([a]))).not.toBe(a);
	});

	it('comment create, edit and delete send a comments hint to the space room', async () => {
		const { cookie, sid } = await setup();
		const node = { id: 'IC_1', body: 'Hi', bodyHTML: '<p>Hi</p>', createdAt: 't', updatedAt: 't', viewerCanUpdate: true, viewerCanDelete: true, author: null, reactionGroups: [] };
		mockGitHub()
			.graphql('CanRead', { node: { id: 'PVT_p1' } })
			// REV-19: hints only for items of this space (I_1 is; I_other is not visible).
			.graphql('Space', (c) => ({ project: project(), issues: ((c as GqlCall).variables.iids as string[]).map((id) => (id === 'I_1' ? issue(1) : null)) }))
			.graphql('AddComment', { addComment: { commentEdge: { node } } })
			.graphql('EditComment', { updateIssueComment: { issueComment: node } })
			.graphql('DeleteComment', { deleteIssueComment: { clientMutationId: null } });
		const live = await call(`/api/spaces/${sid}/live`, { cookie, headers: { upgrade: 'websocket', origin: 'http://localhost' } });
		const ws = live.webSocket!;
		ws.accept();
		const got: { t: string; itemId?: string }[] = [];
		const three = new Promise<void>((resolve) =>
			ws.addEventListener('message', (e) => {
				got.push(JSON.parse(String(e.data)));
				if (got.length === 3) resolve();
			})
		);
		await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'Hi' }) });
		await call('/api/comments/IC_1', { method: 'PATCH', cookie, body: json({ body: 'Hi2', sid, itemId: 'I_other' }) }); // no hint
		await call('/api/comments/IC_1', { method: 'PATCH', cookie, body: json({ body: 'Hi2', sid, itemId: 'I_1' }) });
		expect((await call(`/api/comments/IC_1?sid=${sid}&itemId=I_1`, { method: 'DELETE', cookie })).status).toBe(204);
		await three;
		expect(got.map((h) => [h.t, h.itemId])).toEqual([
			['comments', 'I_1'],
			['comments', 'I_1'],
			['comments', 'I_1']
		]);
		ws.close();
	});
});
