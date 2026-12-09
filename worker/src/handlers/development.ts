import type { Development } from '@boardapp/shared/api';
import { DOCS } from '../gql-docs';
import { gh } from '../ctx';
import { notFound } from '../errors';
import { implement } from '../routes';

interface GhPR {
	id: string;
	number: number;
	title: string;
	url: string;
	state: 'OPEN' | 'MERGED' | 'CLOSED';
	isDraft: boolean;
	repository: { nameWithOwner: string };
}
type Source = ({ __typename: 'PullRequest' } & GhPR) | { __typename: string };
interface DevNode {
	closedByPullRequestsReferences: { nodes: (GhPR | null)[] } | null;
	linkedBranches: { nodes: ({ ref: { name: string; repository: { nameWithOwner: string; url: string } } | null } | null)[] } | null;
	timelineItems: { nodes: ({ __typename: string; source?: Source | null; willCloseTarget?: boolean } | null)[] } | null;
}

const isPR = (s: Source | null | undefined): s is { __typename: 'PullRequest' } & GhPR => !!s && s.__typename === 'PullRequest';

/** Pull requests (closing ones first, then open, merged, closed) and linked branches, deduplicated. */
export function toDevelopment(n: DevNode): Development {
	const prs = new Map<string, Development['pullRequests'][number]>();
	const add = (p: GhPR, closes: boolean) => {
		const old = prs.get(p.id);
		prs.set(p.id, { id: p.id, number: p.number, title: p.title, url: p.url, state: p.state, isDraft: p.isDraft, repo: p.repository.nameWithOwner, closes: closes || !!old?.closes });
	};
	for (const p of n.closedByPullRequestsReferences?.nodes ?? []) if (p) add(p, true);
	for (const t of n.timelineItems?.nodes ?? []) if (t && isPR(t.source)) add(t.source, t.__typename === 'CrossReferencedEvent' ? !!t.willCloseTarget : true);
	const rank = { OPEN: 0, MERGED: 1, CLOSED: 2 } as const;
	const pullRequests = [...prs.values()].sort((a, b) => Number(b.closes) - Number(a.closes) || rank[a.state] - rank[b.state] || b.number - a.number);
	const branches = (n.linkedBranches?.nodes ?? [])
		.map((b) => b?.ref)
		.filter((r): r is NonNullable<typeof r> => !!r)
		.map((r) => ({ name: r.name, repo: r.repository.nameWithOwner, url: `${r.repository.url}/tree/${r.name.split('/').map(encodeURIComponent).join('/')}` }));
	return { pullRequests, branches };
}

implement('GET /items/:iid/development', async (_c, { params, session }) => {
	const d = await gh(session).graphql<{ node: DevNode | null }>(DOCS.Development, { id: params.iid });
	if (!d.node || !('timelineItems' in d.node)) throw notFound('Item not found');
	return toDevelopment(d.node);
});
