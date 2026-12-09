import { z } from 'zod';

/**
 * Organization work types (PLATFORM round 4): the native GitHub issue types of the organization that owns a
 * space. Organization admins can add and edit them from the space's Fields page; everyone else sees them
 * read-only with a note saying why. Personal accounts have no editable native types.
 */

export const ISSUE_TYPE_COLORS = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE'] as const;
export const IssueTypeColor = z.enum(ISSUE_TYPE_COLORS);
export type IssueTypeColor = z.infer<typeof IssueTypeColor>;

export const OrgWorkType = z.object({
	id: z.string(),
	name: z.string(),
	color: z.string().nullable(),
	description: z.string().nullable(),
	isEnabled: z.boolean()
});
export type OrgWorkType = z.infer<typeof OrgWorkType>;

export const OrgWorkTypes = z.object({
	owner: z.string(),
	ownerType: z.enum(['Organization', 'User']),
	/** True when the caller can add and edit the types (organization admin). */
	canManage: z.boolean(),
	/** Why the list is read-only, or null. */
	note: z.string().nullable(),
	types: z.array(OrgWorkType)
});
export type OrgWorkTypes = z.infer<typeof OrgWorkTypes>;

const Name = z.string().trim().min(1).max(64);
export const OrgWorkTypeInput = z.object({ name: Name, color: IssueTypeColor, description: z.string().trim().max(255).nullable().optional() });
export const OrgWorkTypePatch = z.object({
	name: Name.optional(),
	color: IssueTypeColor.optional(),
	description: z.string().trim().max(255).nullable().optional(),
	isEnabled: z.boolean().optional()
});

/** GitHub allows up to 25 issue types per organization. */
export const MAX_ORG_TYPES = 25;

const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };
const Sid = z.object({ sid: z.string() });

export const orgTypeRouteShapes = {
	'GET /spaces/:sid/org-work-types': r({ params: Sid, response: OrgWorkTypes }),
	'POST /spaces/:sid/org-work-types': r({ params: Sid, body: OrgWorkTypeInput, response: OrgWorkType }),
	'PATCH /spaces/:sid/org-work-types/:tid': r({ params: z.object({ sid: z.string(), tid: z.string() }), body: OrgWorkTypePatch, response: OrgWorkType })
};
