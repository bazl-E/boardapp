import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportHistoryPage } from '@boardapp/shared/reports/history';
import { PID, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type Call } from './helpers';
import { REPORT_MAX_CALLS, toReportEvents } from '../src/handlers/reports';

afterEach(() => vi.unstubAllGlobals());

const pidOf = (sid: string) => `${PID}_${sid}`;

/** One ReportItemIds page: issues `from..to-1`; `archived` numbers are archived; `next` the end cursor. */
function idsPage(from: number, to: number, next: string | null, archived: number[] = []) {
	const nodes = [];
	for (let n = from; n < to; n++) nodes.push({ isArchived: archived.includes(n), content: { __typename: 'Issue', id: `I_${n}` } });
	nodes.push({ isArchived: false, content: { __typename: 'DraftIssue' } });
	return { node: { items: { pageInfo: { hasNextPage: !!next, endCursor: next }, nodes } } };
}

/** ReportHistory reply for whatever ids were asked for. */
const history = (pid: string) => (c: Call) => {
	const ids = (c.kind === 'graphql' ? (c.variables.ids as string[]) : []) ?? [];
	return {
		nodes: ids.map((id) => ({
			id,
			createdAt: '2026-11-01T00:00:00Z',
			closedAt: id === 'I_1' ? '2026-11-05T00:00:00Z' : null,
			timelineItems: {
				totalCount: id === 'I_2' ? 150 : 5,
				nodes: [
					{ __typename: 'ClosedEvent', createdAt: '2026-11-05T00:00:00Z' },
					{ __typename: 'ProjectV2ItemStatusChangedEvent', createdAt: '2026-11-02T00:00:00Z', previousStatus: 'To Do', status: 'In Progress', project: { id: pid } },
					{ __typename: 'ProjectV2ItemStatusChangedEvent', createdAt: '2026-11-03T00:00:00Z', previousStatus: 'Backlog', status: 'Ready', project: { id: 'PVT_other' } },
					{ __typename: 'AssignedEvent', createdAt: '2026-11-01T10:00:00Z', assignee: { login: 'riya-k' } },
					{ __typename: 'ReopenedEvent', createdAt: '2026-11-06T00:00:00Z' }
				]
			}
		}))
	};
};

describe('reports history route', () => {
	it('maps events, filters other Projects, sorts by time, flags truncated issues and skips archived ones', async () => {
		const { cookie, userId } = await signIn('rep-1');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('ReportItemIds', idsPage(1, 4, null, [3])).graphql('ReportHistory', history(pidOf(sid)));
		const res = await call(`/api/spaces/${sid}/reports/history`, { cookie });
		expect(res.status).toBe(200);
		const body = (await res.json()) as ReportHistoryPage;
		expect(body.cursor).toBeNull();
		expect(body.items.map((i) => i.id)).toEqual(['I_1', 'I_2']);
		expect(gh.gqlCalls('ReportHistory')[0]!.variables).toEqual({ ids: ['I_1', 'I_2'] });
		expect(gh.gqlCalls('ReportItemIds')[0]!.variables).toEqual({ pid: pidOf(sid), after: null });
		const one = body.items[0]!;
		expect(one.closedAt).toBe('2026-11-05T00:00:00Z');
		expect(one.truncated).toBe(false);
		expect(one.events).toEqual([
			{ t: 'assigned', at: '2026-11-01T10:00:00Z', login: 'riya-k' },
			{ t: 'status', at: '2026-11-02T00:00:00Z', from: 'To Do', to: 'In Progress' },
			{ t: 'closed', at: '2026-11-05T00:00:00Z' },
			{ t: 'reopened', at: '2026-11-06T00:00:00Z' }
		]);
		expect(body.items[1]!.truncated).toBe(true);
		expect(body.calls).toBe(2);
	});

	it('pages: reads 2 id pages per request, hands back the cursor, and continues from it', async () => {
		const { cookie, userId } = await signIn('rep-2');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('ReportItemIds', idsPage(0, 100, 'c1'), idsPage(100, 200, 'c2'), idsPage(200, 230, null))
			.graphql('ReportHistory', history(pidOf(sid)));
		const first = (await (await call(`/api/spaces/${sid}/reports/history`, { cookie })).json()) as ReportHistoryPage;
		expect(first.cursor).toBe('c2');
		expect(first.items).toHaveLength(200);
		// Subrequest budget: 2 id pages + 4 history batches of 50.
		expect(gh.ops()).toEqual(['ReportItemIds', 'ReportItemIds', 'ReportHistory', 'ReportHistory', 'ReportHistory', 'ReportHistory']);
		expect(first.calls).toBe(6);
		expect(gh.gqlCalls('ReportHistory').every((c) => (c.variables.ids as string[]).length <= 50)).toBe(true);
		expect(gh.calls.length).toBeLessThanOrEqual(REPORT_MAX_CALLS);

		gh.calls = [];
		const second = (await (await call(`/api/spaces/${sid}/reports/history?cursor=c2`, { cookie })).json()) as ReportHistoryPage;
		expect(gh.gqlCalls('ReportItemIds')[0]!.variables).toEqual({ pid: pidOf(sid), after: 'c2' });
		expect(second.cursor).toBeNull();
		expect(second.items).toHaveLength(30);
		expect(second.calls).toBe(2);
	});

	it('ids: reads only the named issues in one call, no Project paging; refuses too many or odd ids', async () => {
		const { cookie, userId } = await signIn('rep-ids');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('ReportHistory', history(pidOf(sid)));
		const res = await call(`/api/spaces/${sid}/reports/history?ids=I_1,I_2,I_1`, { cookie });
		expect(res.status).toBe(200);
		const body = (await res.json()) as ReportHistoryPage;
		expect(body.items.map((i) => i.id)).toEqual(['I_1', 'I_2']);
		expect(body).toMatchObject({ cursor: null, calls: 1 });
		expect(gh.ops()).toEqual(['ReportHistory']);
		const many = Array.from({ length: 51 }, (_, i) => `I_${i}`).join(',');
		expect((await call(`/api/spaces/${sid}/reports/history?ids=${many}`, { cookie })).status).toBe(400);
		expect((await call(`/api/spaces/${sid}/reports/history?ids=${encodeURIComponent('I_1,{x}')}`, { cookie })).status).toBe(400);
	});

	it('answers 404 when the Project cannot be read', async () => {
		const { cookie, userId } = await signIn('rep-3');
		const sid = await seedSpace(userId);
		mockGitHub().graphql('ReportItemIds', { node: null });
		expect((await call(`/api/spaces/${sid}/reports/history`, { cookie })).status).toBe(404);
	});

	it('toReportEvents ignores events without a time or an assignee', () => {
		expect(
			toReportEvents(
				[null, { __typename: 'AssignedEvent', createdAt: '2026-11-01T00:00:00Z', assignee: {} }, { __typename: 'UnassignedEvent', createdAt: '2026-11-02T00:00:00Z', assignee: { login: 'sam-ortiz' } }, { __typename: 'ClosedEvent' }],
				'P'
			)
		).toEqual([{ t: 'unassigned', at: '2026-11-02T00:00:00Z', login: 'sam-ortiz' }]);
	});
});
