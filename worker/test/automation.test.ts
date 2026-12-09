import { afterEach, describe, expect, it, vi } from 'vitest';
import { closingRefs, parseSmartCommits, statusSlug } from '../src/automation';
import { config, issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

async function sign(body: string, secret = 'test'): Promise<string> {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
	return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function deliver(event: string, payload: unknown) {
	const body = json(payload);
	return call('/api/webhooks/github', {
		method: 'POST',
		csrf: false,
		body,
		headers: { 'x-hub-signature-256': await sign(body), 'x-github-delivery': crypto.randomUUID(), 'x-github-event': event }
	});
}

describe('automation parsing', () => {
	it('finds closing references in a PR', () => {
		expect(closingRefs('Fixes #12 and closes acme/api#3. Related to #9. resolved: #4')).toEqual([
			{ repo: null, number: 12 },
			{ repo: 'acme/api', number: 3 },
			{ repo: null, number: 4 }
		]);
	});
	it('parses smart commit commands per key', () => {
		expect(parseSmartCommits('APP-12 #comment Looks good #in-progress\nAPP-3 app-4 #done\nunrelated #done', 'APP')).toEqual([
			{ key: 'APP-12', comment: 'Looks good', statusSlug: 'in-progress' },
			{ key: 'APP-3', statusSlug: 'done' },
			{ key: 'APP-4', statusSlug: 'done' }
		]);
		expect(parseSmartCommits('APP-5 just a mention', 'APP')).toEqual([]);
		expect(statusSlug('In Progress')).toBe('in-progress');
	});
});

describe('automation in poll mode', () => {
	it('the changes poll applies the open-PR rule to a changed to-do item', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = config({ automation: { prOpened: 'st_prog', prMerged: null } });
		const gh = mockGitHub()
			.graphql('Changes', { project: { id: 'P', updatedAt: '2020-01-01T00:00:00Z' }, search: { issueCount: 1, nodes: [{ __typename: 'Issue', id: 'I_1' }] } })
			.graphql('Space', { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('LinkedPrStates', { nodes: [{ id: 'I_1', closedByPullRequestsReferences: { nodes: [{ state: 'OPEN', merged: false, isDraft: false }] } }] })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_prog' }) } });
		const res = await call(`/api/spaces/${sid}/changes?since=2026-12-01T00:00:00.000Z`, { cookie });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Changes', 'Space', 'LinkedPrStates', 'SetField', 'Issue']);
	});
});

describe('automation from webhooks', () => {
	it('a merged PR that fixes an issue moves it to the merged status', async () => {
		const { userId } = await signIn('alice');
		await seedSpace(userId);
		const cfg = config({ automation: { prOpened: 'st_prog', prMerged: 'st_done' } });
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_1' } } })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } });
		const res = await deliver('pull_request', { action: 'closed', repository: { full_name: 'acme/web' }, pull_request: { title: 'Login', body: 'Fixes #1', merged: true }, sender: { login: 'bob' } });
		expect(res.status).toBe(202);
		expect(gh.ops()).toContain('CloseAndSet');
		expect(gh.gqlCalls('IssueIdByNumber')[0]!.variables).toEqual({ owner: 'acme', name: 'web', n: 1 });
	});

	it('does nothing for a PR closed without merging, or with no rule', async () => {
		const { userId } = await signIn('alice');
		await seedSpace(userId);
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [] });
		await deliver('pull_request', { action: 'closed', repository: { full_name: 'acme/web' }, pull_request: { body: 'Fixes #1', merged: false } });
		await deliver('pull_request', { action: 'opened', repository: { full_name: 'acme/web' }, pull_request: { body: 'Fixes #1' } });
		expect(gh.ops().filter((o) => o !== 'Space')).toEqual([]);
	});

	it('smart commits comment and move when the space turns them on', async () => {
		const { userId } = await signIn('alice');
		await seedSpace(userId);
		const cfg = config({ smartCommits: true });
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(2, { statusId: 'st_todo' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_2' } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(2, { statusId: 'st_prog' }) } })
			.on('POST', '/repos/acme/web/issues/2/comments', { id: 1 });
		await deliver('push', { repository: { full_name: 'acme/web' }, commits: [{ id: 'abcdef1234', message: 'APP-2 #comment Started #in-progress', author: { username: 'bob' } }] });
		const comment = gh.calls.find((x) => x.kind === 'rest' && x.path.endsWith('/comments')) as { body: { body: string } } | undefined;
		expect(comment?.body.body).toContain('Started');
		expect(comment?.body.body).toContain('abcdef1');
		expect(gh.ops()).toContain('SetField');
	});
});
