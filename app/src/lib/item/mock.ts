import type { Comment } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/server';

/**
 * Item view routes the MockServer does not have yet (mock mode only): comment reactions, transfer to another
 * linked repository, and a symmetric "relates to" (GitHub shows the link on both issues).
 */
export function installItemMock(server: MockServer): void {
	const r = server.routes as Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;

	r['POST /comments/:cid/reactions'] = ({ params, body }) => {
		const { c } = server.findComment(params.cid!) as { c: Comment };
		c.reactions = { ...(c.reactions ?? {}), [body.content]: (c.reactions?.[body.content] ?? 0) + 1 };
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

	const relates = r['POST /items/:iid/relates'];
	r['POST /items/:iid/relates'] = (i) => {
		const out = relates ? relates(i) : { ok: true };
		const { it: other } = server.findItem(i.body.issueId);
		if (!other.related.includes(i.params.iid!)) other.related.push(i.params.iid!);
		return out;
	};
}
