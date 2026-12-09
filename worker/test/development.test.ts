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

describe('GET /items/:iid/deployments', () => {
	it('lists deployments of linked pull requests, newest first, once each', async () => {
		const { cookie } = await signIn('dev-deploy');
		const dep = (id: string, env: string, at: string) => ({ id, environment: env, state: 'ACTIVE', createdAt: at, latestStatus: { environmentUrl: `https://${env}.example`, logUrl: null } });
		mockGitHub().graphql('Deployments', {
			node: {
				closedByPullRequestsReferences: {
					nodes: [
						{ number: 4, url: 'u', commits: { nodes: [{ commit: { deployments: { nodes: [dep('D1', 'staging', '2026-12-01T00:00:00Z'), dep('D2', 'production', '2026-12-02T00:00:00Z')] } } }] } },
						{ number: 5, url: 'u', commits: { nodes: [{ commit: { deployments: { nodes: [dep('D1', 'staging', '2026-12-01T00:00:00Z')] } } }] } }
					]
				}
			}
		});
		const res = await call('/api/items/I_1/deployments', { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { deployments: { id: string; environment: string; url: string; pr: number }[] };
		expect(d.deployments.map((x) => [x.id, x.environment, x.pr])).toEqual([
			['D2', 'production', 4],
			['D1', 'staging', 4]
		]);
		expect(d.deployments[0]!.url).toBe('https://production.example');
	});
});

describe('POST /items/:iid/branch', () => {
	const base = (oid: string | null) => ({
		node: { id: 'I_1', repository: { id: 'R_1', nameWithOwner: 'acme/app', url: 'https://github.com/acme/app', defaultBranchRef: oid ? { name: 'main', target: { oid } } : null } }
	});
	it('creates a linked branch from the default branch head', async () => {
		const { cookie } = await signIn('dev-branch');
		const gh = mockGitHub().graphql('BranchBase', base('abc123')).graphql('CreateBranch', { createLinkedBranch: { linkedBranch: { ref: { name: 'APP-1-fix-login' } } } });
		const res = await call('/api/items/I_1/branch', { cookie, method: 'POST', body: JSON.stringify({ name: 'APP-1-fix-login' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ name: 'APP-1-fix-login', repo: 'acme/app', url: 'https://github.com/acme/app/tree/APP-1-fix-login' });
		expect(gh.gqlCalls('CreateBranch')[0]!.variables).toEqual({ issue: 'I_1', oid: 'abc123', name: 'APP-1-fix-login', repo: 'R_1' });
	});
	it('refuses an empty repository and bad names', async () => {
		const { cookie } = await signIn('dev-branch-2');
		mockGitHub().graphql('BranchBase', base(null));
		expect((await call('/api/items/I_1/branch', { cookie, method: 'POST', body: JSON.stringify({ name: 'APP-1-x' }) })).status).toBe(400);
		expect((await call('/api/items/I_1/branch', { cookie, method: 'POST', body: JSON.stringify({ name: 'bad name' }) })).status).toBe(400);
	});
});
