import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { issue, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const votes = (n: number, mine: boolean) => ({ node: { id: 'I_1', reactionGroups: [{ content: 'HEART', viewerHasReacted: true, reactors: { totalCount: 9 } }, { content: 'THUMBS_UP', viewerHasReacted: mine, reactors: { totalCount: n } }] } });

describe('watchers and votes', () => {
	it('lists watchers and counts +1 votes', async () => {
		const { cookie, userId } = await signIn('social-1');
		const sid = await seedSpace(userId);
		await env.DB.prepare('insert or ignore into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(userId, sid, 'I_1').run();
		mockGitHub().graphql('Space', { project: project(), issues: [issue(1)] }).graphql('ItemVotes', votes(3, true));
		const res = await call(`/api/items/I_1/social?sid=${sid}`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { watchers: { login: string }[]; votes: number; voted: boolean };
		expect(d.watchers.map((w) => w.login)).toEqual(['social-1']);
		expect(d).toMatchObject({ votes: 3, voted: true });
	});

	it('vote and unvote send a +1 reaction', async () => {
		const { cookie } = await signIn('social-2');
		const gh = mockGitHub().graphql('React', { addReaction: { clientMutationId: null } }).graphql('Unreact', { removeReaction: { clientMutationId: null } });
		expect((await call('/api/items/I_1/vote', { cookie, method: 'PUT' })).status).toBe(200);
		expect(gh.gqlCalls('React')[0]!.variables).toEqual({ id: 'I_1', content: 'THUMBS_UP' });
		expect((await call('/api/items/I_1/vote', { cookie, method: 'DELETE' })).status).toBe(200);
	});

	it('presence: viewers of an item through the space room, leave drops you', async () => {
		const a = await signIn('viewer-a');
		const b = await signIn('viewer-b');
		const sid = await seedSpace(a.userId);
		mockGitHub().graphql('CanRead', { node: { id: 'PVT_p1' } }, { node: { id: 'PVT_p1' } }, { node: { id: 'PVT_p1' } });
		const beat = (cookie: string, leave?: boolean) => call('/api/items/I_1/presence', { cookie, method: 'PUT', body: JSON.stringify({ sid, leave }) });
		await beat(a.cookie);
		const r = (await (await beat(b.cookie)).json()) as { viewers: { login: string }[] };
		expect(r.viewers.map((v) => v.login).sort()).toEqual(['viewer-a', 'viewer-b']);
		const after = (await (await beat(a.cookie, true)).json()) as { viewers: { login: string }[] };
		expect(after.viewers.map((v) => v.login)).toEqual(['viewer-b']);
	});

	it('adds and removes another person who signed in; unknown people are refused', async () => {
		const { cookie, userId } = await signIn('social-3');
		await signIn('social-friend');
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project(), issues: [issue(1)] }, { project: project(), issues: [issue(1)] }, { project: project(), issues: [issue(1)] });
		const send = (method: string, login: string) => call('/api/items/I_1/watchers', { cookie, method, body: JSON.stringify({ sid, login }) });
		expect((await send('PUT', 'social-friend')).status).toBe(200);
		const row = await env.DB.prepare('select count(*) as n from watches w join users u on u.id = w.user_id where u.login = ?1').bind('social-friend').first<{ n: number }>();
		expect(row!.n).toBe(1);
		expect((await send('PUT', 'nobody-here')).status).toBe(400);
		expect((await send('DELETE', 'social-friend')).status).toBe(200);
	});
});
