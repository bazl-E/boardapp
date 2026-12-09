import { afterEach, describe, expect, it, vi } from 'vitest';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const pr = (n: number, state: 'OPEN' | 'MERGED' | 'CLOSED', repo = 'acme/app') => ({
	__typename: 'PullRequest',
	id: `PR_${n}`,
	number: n,
	title: `PR ${n}`,
	url: `https://github.com/${repo}/pull/${n}`,
	state,
	isDraft: false,
	repository: { nameWithOwner: repo }
});

describe('GET /items/:iid/development', () => {
	it('lists closing, connected and mentioning pull requests once each, closing ones first, plus linked branches', async () => {
		const { cookie } = await signIn('dev-panel');
		const gh = mockGitHub().graphql('Development', {
			node: {
				closedByPullRequestsReferences: { nodes: [pr(7, 'MERGED')] },
				linkedBranches: { nodes: [{ ref: { name: 'feat/login-fix', repository: { nameWithOwner: 'acme/app', url: 'https://github.com/acme/app' } } }, null] },
				timelineItems: {
					nodes: [
						{ __typename: 'CrossReferencedEvent', willCloseTarget: false, source: pr(9, 'OPEN', 'acme/web') },
						{ __typename: 'CrossReferencedEvent', willCloseTarget: false, source: { __typename: 'Issue' } },
						{ __typename: 'ConnectedEvent', source: pr(7, 'MERGED') },
						{ __typename: 'CrossReferencedEvent', willCloseTarget: true, source: pr(11, 'CLOSED') }
					]
				}
			}
		});
		const res = await call('/api/items/I_1/development', { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { pullRequests: { number: number; state: string; closes: boolean; repo: string }[]; branches: { name: string; url: string }[] };
		expect(d.pullRequests.map((p) => [p.number, p.state, p.closes])).toEqual([
			[7, 'MERGED', true],
			[11, 'CLOSED', true],
			[9, 'OPEN', false]
		]);
		expect(d.pullRequests[2]!.repo).toBe('acme/web');
		expect(d.branches).toEqual([{ name: 'feat/login-fix', repo: 'acme/app', url: 'https://github.com/acme/app/tree/feat/login-fix' }]);
		expect(gh.gqlCalls('Development')[0]!.variables.id).toBe('I_1');
	});

	it('404s when the id is not an issue', async () => {
		const { cookie } = await signIn('dev-panel-2');
		mockGitHub().graphql('Development', { node: null });
		expect((await call('/api/items/X_1/development', { cookie })).status).toBe(404);
	});
});
