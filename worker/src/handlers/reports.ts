// Reports: GET /spaces/:sid/reports/history. The status, close, reopen and assignment timeline of the
// space's issues, paged. One request reads at most 2 pages of item ids (100 each) and their history in
// batches of 50 issues, so a page costs at most 2 + 4 = 6 GitHub calls (hard cap 19), well under the
// free plan's 50 subrequests. Only reshaping happens here, to stay inside 10 ms of CPU.
import type { ItemHistory, ReportEvent } from '@boardapp/shared/reports/history';
import { gh } from '../ctx';
import { notFound } from '../errors';
import { DOCS } from '../gql-docs';
import { implement } from '../routes';
import { getSpaceRow } from '../space';

export const REPORT_ID_PAGES = 2;
export const REPORT_BATCH = 50;
export const REPORT_MAX_CALLS = 19;

interface IdsPage {
	node: {
		items?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ({ isArchived: boolean; content: { __typename: string; id?: string } | null } | null)[] };
	} | null;
}

export interface HistoryNode {
	__typename: string;
	createdAt?: string;
	previousStatus?: string | null;
	status?: string | null;
	project?: { id: string } | null;
	assignee?: { login?: string } | null;
}

interface HistoryReply {
	nodes: ({ id?: string; createdAt?: string; closedAt?: string | null; timelineItems?: { totalCount: number; nodes: (HistoryNode | null)[] } } | null)[];
}

/** Timeline nodes to report events, in time order. Status changes of other Projects are left out. */
export function toReportEvents(nodes: (HistoryNode | null)[], projectId: string): ReportEvent[] {
	const out: ReportEvent[] = [];
	for (const n of nodes) {
		if (!n?.createdAt) continue;
		const at = n.createdAt;
		switch (n.__typename) {
			case 'ProjectV2ItemStatusChangedEvent':
				if (n.project?.id === projectId) out.push({ t: 'status', at, from: n.previousStatus || null, to: n.status || null });
				break;
			case 'ClosedEvent':
				out.push({ t: 'closed', at });
				break;
			case 'ReopenedEvent':
				out.push({ t: 'reopened', at });
				break;
			case 'AssignedEvent':
			case 'UnassignedEvent':
				if (n.assignee?.login) out.push({ t: n.__typename === 'AssignedEvent' ? 'assigned' : 'unassigned', at, login: n.assignee.login });
				break;
		}
	}
	return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

implement('GET /spaces/:sid/reports/history', async (c, { params, query, session }) => {
	const { row } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	let calls = 0;
	let after: string | null = query.cursor || null;
	let cursor: string | null = null;
	const ids: string[] = [];
	for (let p = 0; p < REPORT_ID_PAGES; p++) {
		const d = await github.graphql<IdsPage>(DOCS.ReportItemIds, { pid: row.project_node_id, after });
		calls++;
		const conn = d.node?.items;
		if (!conn) {
			if (p === 0) throw notFound('You cannot open this space on GitHub, or the Project was deleted');
			break;
		}
		for (const n of conn.nodes) if (n && !n.isArchived && n.content?.__typename === 'Issue' && n.content.id) ids.push(n.content.id);
		if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) {
			cursor = null;
			break;
		}
		after = cursor = conn.pageInfo.endCursor;
	}
	const items: ItemHistory[] = [];
	for (let i = 0; i < ids.length && calls < REPORT_MAX_CALLS; i += REPORT_BATCH) {
		const h = await github.graphql<HistoryReply>(DOCS.ReportHistory, { ids: ids.slice(i, i + REPORT_BATCH) }, { allowPartial: true });
		calls++;
		for (const n of h.nodes ?? []) {
			if (!n?.id || !n.createdAt) continue;
			const tl = n.timelineItems?.nodes ?? [];
			items.push({
				id: n.id,
				createdAt: n.createdAt,
				closedAt: n.closedAt ?? null,
				events: toReportEvents(tl, row.project_node_id),
				truncated: (n.timelineItems?.totalCount ?? 0) > tl.length
			});
		}
	}
	return { items, cursor, calls };
});
