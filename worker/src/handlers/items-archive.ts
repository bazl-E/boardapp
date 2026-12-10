import { DOCS } from '../gql-docs';
import { itemsHint } from '../ctx';
import { implement } from '../routes';
import { loadSpace, requireIssue, requireProjectItem, toItem, type GhIssue, type GhValues } from '../space';

interface ItemsPage {
	node: { items: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (GhValues & { content: (GhIssue & { __typename: string }) | null })[] } } | null;
}

implement('POST /items/:iid/archive', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const pi = requireProjectItem(s, requireIssue(s, params.iid));
	await s.github.graphql(DOCS.ArchiveItem, { pid: s.project.id, item: pi.id });
	itemsHint(c, s.row.id, session, [params.iid]);
	return { ok: true as const };
});

implement('DELETE /items/:iid/archive', async (c, { params, query, session }) => {
	const s = await loadSpace(c, session, query.sid, [params.iid]);
	const pi = requireProjectItem(s, requireIssue(s, params.iid));
	await s.github.graphql(DOCS.UnarchiveItem, { pid: s.project.id, item: pi.id });
	itemsHint(c, s.row.id, session, [params.iid]);
	return { ok: true as const };
});

/** Archived issues of the space (first 10 pages of archived items, newest change first). */
implement('GET /spaces/:sid/archived', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const out = [];
	let after: string | null = null;
	for (let page = 0; page < 10; page++) {
		// GitHub's `items` returns only items that are not archived unless archivedStates says otherwise.
		const d: ItemsPage = await s.github.graphql<ItemsPage>(DOCS.ArchivedItems, { pid: s.project.id, after });
		const conn = d.node?.items;
		if (!conn) break;
		for (const n of conn.nodes) if (n.isArchived && n.content?.__typename === 'Issue') out.push(toItem(s.config, s.keyRepos, n.content, n));
		if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) break;
		after = conn.pageInfo.endCursor;
	}
	return { items: out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
});
