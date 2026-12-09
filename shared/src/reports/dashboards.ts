// Private dashboards (one person's own, per space, kept in D1). Shared dashboards live in the space config.
import { z } from 'zod';
import { Dashboard } from '../domain';

/** At most this many private dashboards per person and space. */
export const MAX_PRIVATE_DASHBOARDS = 20;

const Params = z.object({ sid: z.string() });
const ParamsId = z.object({ sid: z.string(), did: z.string().regex(/^[\w-]{1,40}$/) });

export const dashboardRouteShapes = {
	'GET /spaces/:sid/dashboards': {
		params: Params,
		query: z.object({}).strict(),
		body: z.object({}).strict(),
		response: z.object({ dashboards: z.array(Dashboard) })
	},
	'PUT /spaces/:sid/dashboards/:did': {
		params: ParamsId,
		query: z.object({}).strict(),
		body: Dashboard,
		response: Dashboard
	},
	'DELETE /spaces/:sid/dashboards/:did': {
		params: ParamsId,
		query: z.object({}).strict(),
		body: z.object({}).strict(),
		response: z.null()
	}
} as const;
