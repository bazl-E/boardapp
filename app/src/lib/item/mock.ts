import type { Comment } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import { installCustomFieldMock, MOCK_CUSTOM_FIELDS } from './mock-custom';
import { installArchiveMock } from './mock-archive';
import { installSocialMock } from './mock-social';
import { installRulesMock } from './mock-rules';
import { installMergeMock } from '../backlog/mock-merge';
import { installSprintAutoMock } from '../sprint/mock-sprint-auto';
import { installBoardMock } from '../board/mock-board';
import { installHistoryMock } from './mock-history';
import { installMoveMock } from '../backlog/mock-move';
import { installWorklogMock } from './mock-worklog';

/**
 * Item view routes the MockServer does not have yet (mock mode only): comment reactions, transfer to another
 * linked repository, a symmetric "relates to" (GitHub shows the link on both issues), and the Development panel
 * (APP-7 has a merged closing PR, an open PR that mentions it and a linked branch; other items have none).
 */
export function installItemMock(server: MockServer): void {
	installSprintAutoMock(server);
	const r = server.routes as Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;

	r['POST /comments/:cid/reactions'] = ({ params, body }) => {
		const { c } = server.findComment(params.cid!) as { c: Comment };
		if (c.myReactions?.includes(body.content)) return { ok: true }; // GitHub: one reaction of a kind per user
		c.reactions = { ...(c.reactions ?? {}), [body.content]: (c.reactions?.[body.content] ?? 0) + 1 };
		c.myReactions = [...(c.myReactions ?? []), body.content];
		return { ok: true };
	};
	r['DELETE /comments/:cid/reactions'] = ({ params, query }) => {
		const { c } = server.findComment(params.cid!) as { c: Comment };
		const k = query.content!;
		if (!c.myReactions?.includes(k)) return { ok: true };
		const n = Math.max(0, (c.reactions?.[k] ?? 0) - 1);
		const next = { ...(c.reactions ?? {}) };
		if (n) next[k] = n;
		else delete next[k];
		c.reactions = next;
		c.myReactions = c.myReactions.filter((x) => x !== k);
		return { ok: true };
	};

	r['POST /items/:iid/transfer'] = ({ params, body }) => {
		const { s, it } = server.findItem(params.iid!);
		server.write(s);
		const repo = s.repos.find((x) => x.id === body.repoId);
		if (!repo) throw new MockError(400, 'invalid', 'The target repository is not linked to the space');
		if (repo.id === it.repo) throw new MockError(400, 'invalid', 'The item is already in that repository');
		const n = Math.max(0, ...s.items.filter((x) => x.repo === repo.id).map((x) => x.number)) + 1;
		Object.assign(it, { repo: repo.id, repoName: repo.fullName, number: n, key: `${s.space.key}-${repo.name}-${n}`, updatedAt: new Date().toISOString() });
		return server.toItem(s, it);
	};

	// Deployments: APP-7's merged pull request went to staging and production.
	r['GET /items/:iid/deployments'] = ({ params }) => {
		const { it } = server.findItem(params.iid!);
		if (it.key !== 'APP-7') return { deployments: [] };
		return {
			deployments: [
				{ id: 'DE_2', environment: 'production', state: 'ACTIVE', createdAt: '2026-12-08T10:00:00Z', url: 'https://app.example.com', pr: 41 },
				{ id: 'DE_1', environment: 'staging', state: 'INACTIVE', createdAt: '2026-12-07T15:00:00Z', url: 'https://staging.example.com', pr: 41 }
			]
		};
	};

	// Branches made with "Create branch" (POST /items/:iid/branch), per item id.
	const made = new Map<string, { name: string; repo: string; url: string }[]>();
	r['POST /items/:iid/branch'] = ({ params, body }) => {
		const { it } = server.findItem(params.iid!);
		const list = made.get(it.id) ?? [];
		if (list.some((b) => b.name === body.name)) throw new MockError(422, 'github_error', 'A branch with that name already exists');
		const b = { name: body.name as string, repo: it.repoName, url: `https://github.com/${it.repoName}/tree/${body.name}` };
		made.set(it.id, [...list, b]);
		return b;
	};

	r['GET /items/:iid/development'] = ({ params }) => {
		const { it } = server.findItem(params.iid!);
		const own = made.get(it.id) ?? [];
		if (it.key !== 'APP-7') return { pullRequests: [], branches: own };
		const pr = (n: number, title: string, state: 'OPEN' | 'MERGED' | 'CLOSED', closes: boolean) => ({
			id: `PR_${n}`,
			number: n,
			title,
			url: `https://github.com/${it.repoName}/pull/${n}`,
			state,
			isDraft: false,
			repo: it.repoName,
			closes
		});
		return {
			pullRequests: [pr(41, 'Refresh the token before it expires', 'MERGED', true), pr(44, 'Log the redirect chain (APP-7)', 'OPEN', false)],
			branches: [{ name: 'fix/APP-7-token-refresh', repo: it.repoName, url: `https://github.com/${it.repoName}/tree/fix/APP-7-token-refresh` }, ...own]
		};
	};

	installCustomFieldMock(server, () => MOCK_CUSTOM_FIELDS);
	installArchiveMock(server);
	installSocialMock(server);
	installRulesMock(server);
	installBoardMock(server);
	installMergeMock(server);
	// After the custom field mock (it adds the time fields to that list), before History (it records estimates).
	installWorklogMock(server);

	const relates = r['POST /items/:iid/relates'];
	r['POST /items/:iid/relates'] = (i) => {
		const out = relates ? relates(i) : { ok: true };
		const { it: other } = server.findItem(i.body.issueId);
		if (!other.related.includes(i.params.iid!)) other.related.push(i.params.iid!);
		return out;
	};
	// Last, so it sees every write route as the other installers left it.
	installHistoryMock(server);
	// The item view's Move to another space uses the bulk move's transfer op.
	installMoveMock(server);
}
