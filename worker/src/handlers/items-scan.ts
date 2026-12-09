import { ISSUE_F, VALUES_F, type GhIssue, type GhValues, type SpaceCtx } from '../space';

export const ITEMS_Q = `query Items($pid: ID!, $after: String) {
  node(id: $pid) { ... on ProjectV2 { items(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ...ValuesF content { __typename ... on Issue { ...IssueF } } } } } }
}
${ISSUE_F}${VALUES_F}`;

export interface ScannedItem {
	issue: GhIssue;
	values: GhValues;
	position: number;
}

interface ItemsPage {
	node: { items: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (GhValues & { content: (GhIssue & { __typename: string }) | null })[] } } | null;
}

/** Cursor we hand out: `<position offset>.<GitHub cursor>`. */
export function encodeCursor(offset: number, gh: string): string {
	return `${offset}.${gh}`;
}
export function decodeCursor(c: string | undefined): { offset: number; after: string | null } {
	if (!c) return { offset: 0, after: null };
	const i = c.indexOf('.');
	const offset = Number(c.slice(0, i));
	return { offset: Number.isFinite(offset) ? offset : 0, after: c.slice(i + 1) || null };
}

/**
 * Read Project items page by page (100 each), issues only, skipping archived items.
 * Stops after `maxPages` and returns the cursor to continue from (null when done).
 */
export async function scanPages(s: SpaceCtx, maxPages: number, cursor?: string): Promise<{ items: ScannedItem[]; cursor: string | null }> {
	let { offset, after } = decodeCursor(cursor);
	const items: ScannedItem[] = [];
	for (let page = 0; page < maxPages; page++) {
		const d = await s.github.graphql<ItemsPage>(ITEMS_Q, { pid: s.project.id, after });
		const conn = d.node?.items;
		if (!conn) break;
		for (const n of conn.nodes) {
			const pos = offset++;
			if (n.isArchived || !n.content || n.content.__typename !== 'Issue') continue;
			items.push({ issue: n.content, values: n, position: pos });
		}
		if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) return { items, cursor: null };
		after = conn.pageInfo.endCursor;
	}
	return { items, cursor: after ? encodeCursor(offset, after) : null };
}

/** All items up to `maxPages` pages (for server-side work such as status moves and sprint completion). */
export async function scanItems(s: SpaceCtx, maxPages: number): Promise<ScannedItem[]> {
	return (await scanPages(s, maxPages)).items;
}
