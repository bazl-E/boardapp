import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issue, project, REPO, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const DOCS_REPO = { id: 'R_2', name: 'docs', nameWithOwner: 'acme/docs', isPrivate: true, viewerPermission: 'ADMIN', owner: { login: 'acme' } };
const OTHER = { id: 'R_9', name: 'notes', nameWithOwner: 'someone/notes', isPrivate: false, viewerPermission: 'ADMIN', owner: { login: 'someone' } };
const put = (sid: string, cookie: string, repoIds: string[]) => call(`/api/spaces/${sid}/repos`, { cookie, method: 'PUT', body: JSON.stringify({ repoIds }) });

describe('space repositories (Details > Repositories)', () => {
	it('links a new repository of the same owner and keeps the linked one', async () => {
		const { cookie, userId } = await signIn('repos-1');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('ReposById', { nodes: [REPO, DOCS_REPO] })
			.graphql('LinkRepo', { linkProjectV2ToRepository: { repository: { id: 'R_2' } } });
		const res = await put(sid, cookie, [REPO.id, 'R_2', 'R_2']);
		expect(res.status).toBe(200);
		expect(((await res.json()) as { repos: { fullName: string }[] }).repos.map((r) => r.fullName)).toEqual(['acme/web', 'acme/docs']);
		// Only the new repository is linked on GitHub; duplicates in the request count once.
		expect(gh.gqlCalls('LinkRepo').map((x) => x.variables.rid)).toEqual(['R_2']);
		expect(gh.gqlCalls('UnlinkRepo')).toHaveLength(0);
		const rows = await env.DB.prepare('select repo_full_name from space_repos where space_id = ?1 order by repo_full_name').bind(sid).all<{ repo_full_name: string }>();
		expect(rows.results.map((r) => r.repo_full_name)).toEqual(['acme/docs', 'acme/web']);
	});

	it('refuses repositories of another owner before calling GitHub to link', async () => {
		const { cookie, userId } = await signIn('repos-2');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('Space', { project: project(), issues: [] }).graphql('ReposById', { nodes: [REPO, OTHER] });
		const res = await put(sid, cookie, [REPO.id, OTHER.id]);
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: { message: string } }).error.message).toContain('someone/notes');
		expect(gh.gqlCalls('LinkRepo')).toHaveLength(0);
	});

	it('is for space admins only', async () => {
		const { cookie, userId } = await signIn('repos-3');
		const sid = await seedSpace(userId);
		const p = project();
		p.repositories.nodes = [{ ...REPO, viewerPermission: 'WRITE' }];
		const gh = mockGitHub().graphql('Space', { project: p, issues: [] });
		const res = await put(sid, cookie, [REPO.id, 'R_2']);
		expect(res.status).toBe(403);
		expect(gh.gqlCalls('ReposById')).toHaveLength(0);
	});

	it('takes at most 20 repositories', async () => {
		const { cookie, userId } = await signIn('repos-4');
		const sid = await seedSpace(userId);
		const res = await put(sid, cookie, Array.from({ length: 21 }, (_, i) => `R_${i}`));
		expect(res.status).toBe(400);
	});
});

describe('move an item to another repository of the space', () => {
	const moved = (attached: boolean) => ({
		node: { ...issue(1), id: 'I_new', number: 1, repository: { id: 'R_2', name: 'docs', nameWithOwner: 'acme/docs' }, projectItems: { nodes: attached ? issue(1).projectItems.nodes : [] } }
	});
	async function setup(login: string) {
		const { cookie, userId } = await signIn(login);
		const sid = await seedSpace(userId);
		await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_2', 'acme/docs')").bind(sid).run();
		return { cookie, sid };
	}

	it('waits for GitHub to attach the moved issue to the Project instead of reporting a failure', async () => {
		const { cookie, sid } = await setup('move-1');
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.graphql('Transfer', { transferIssue: { issue: { id: 'I_new' } } })
			// Seen on real GitHub: right after the transfer the new issue is not yet in the Project.
			.graphql('Issue', moved(false), moved(true));
		const res = await call('/api/items/I_1/transfer', { cookie, method: 'POST', body: JSON.stringify({ sid, repoId: 'R_2' }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { id: string; repoName: string }).id).toBe('I_new');
		expect(gh.gqlCalls('Issue')).toHaveLength(2);
		expect(gh.gqlCalls('AddToProject')).toHaveLength(0);
	});

	it('adds the moved issue to the Project when GitHub never attaches it', async () => {
		const { cookie, sid } = await setup('move-2');
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.graphql('Transfer', { transferIssue: { issue: { id: 'I_new' } } })
			.graphql('Issue', moved(false), moved(false), moved(false), moved(false), moved(true))
			.graphql('AddToProject', { addProjectV2ItemById: { item: { id: 'PVTI_new' } } });
		const res = await call('/api/items/I_1/transfer', { cookie, method: 'POST', body: JSON.stringify({ sid, repoId: 'R_2' }) });
		expect(res.status).toBe(200);
		expect(gh.gqlCalls('AddToProject')[0]!.variables).toMatchObject({ cid: 'I_new' });
	});
});
