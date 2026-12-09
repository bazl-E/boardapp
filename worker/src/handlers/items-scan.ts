import { DOCS } from '../gql-docs';
import { type GhIssue, type GhValues, type SpaceCtx } from '../space';

export const ITEMS_Q = DOCS.Items;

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

/**
 * Scan from `cursor` collecting items that match `pick`, within a page budget (REV-02).
 * Stops when `max` matches are found or `maxPages` pages were read. `done` is true only when the
 * scan reached the last page; otherwise `cursor` is where the next request continues (the page
 * that held the first match left over is read again, so nothing is skipped).
 */
export async function scanMatching(
	s: SpaceCtx,
	pick: (it: ScannedItem) => boolean,
	opts: { maxPages: number; max: number; cursor?: string }
): Promise<{ matches: ScannedItem[]; scanned: ScannedItem[]; done: boolean; cursor: string | null; leftover: number }> {
	let cursor = opts.cursor;
	const matches: ScannedItem[] = [];
	const scanned: ScannedItem[] = [];
	for (let page = 0; page < opts.maxPages; page++) {
		const start = cursor;
		const r = await scanPages(s, 1, cursor);
		scanned.push(...r.items);
		const hits = r.items.filter(pick);
		if (matches.length + hits.length > opts.max) {
			const room = opts.max - matches.length;
			matches.push(...hits.slice(0, room));
			return { matches, scanned, done: false, cursor: start ?? '', leftover: hits.length - room };
		}
		matches.push(...hits);
		if (!r.cursor) return { matches, scanned, done: true, cursor: null, leftover: 0 };
		cursor = r.cursor;
		if (matches.length === opts.max) return { matches, scanned, done: false, cursor, leftover: 0 };
	}
	return { matches, scanned, done: false, cursor: cursor ?? null, leftover: 0 };
}
