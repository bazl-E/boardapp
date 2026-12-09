// Reports: the history contract (GET /spaces/:sid/reports/history) shared by the Worker, the mock and the app.
import { z } from 'zod';

/** One history event. Status names come straight from GitHub (the timeline stores names, not option ids). */
export const ReportEvent = z.discriminatedUnion('t', [
	z.object({ t: z.literal('status'), at: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
	z.object({ t: z.literal('closed'), at: z.string() }),
	z.object({ t: z.literal('reopened'), at: z.string() }),
	z.object({ t: z.literal('assigned'), at: z.string(), login: z.string() }),
	z.object({ t: z.literal('unassigned'), at: z.string(), login: z.string() })
]);
export type ReportEvent = z.infer<typeof ReportEvent>;

/** One issue's history: events in time order. `truncated` when the issue had more events than one read returns. */
export const ItemHistory = z.object({
	id: z.string(),
	createdAt: z.string(),
	closedAt: z.string().nullable(),
	events: z.array(ReportEvent),
	truncated: z.boolean()
});
export type ItemHistory = z.infer<typeof ItemHistory>;

export const ReportHistoryPage = z.object({
	items: z.array(ItemHistory),
	cursor: z.string().nullable(),
	/** GitHub calls this page cost (for the budget tests and the progress bar). */
	calls: z.number().int()
});
export type ReportHistoryPage = z.infer<typeof ReportHistoryPage>;

/** Most issue ids one `ids` request may name. */
export const REPORT_IDS_MAX = 50;

/** Route definition, spread into `routes` in ../api.ts. */
export const reportRouteShapes = {
	'GET /spaces/:sid/reports/history': {
		params: z.object({ sid: z.string() }),
		// `ids`: up to REPORT_IDS_MAX issue node ids, comma separated: the history of just those issues in one
		// GitHub call (the board's days-in-column dots), instead of paging through the whole Project.
		query: z.object({ cursor: z.string().optional(), ids: z.string().max(4000).optional() }),
		body: z.object({}).strict(),
		response: ReportHistoryPage
	}
} as const;
