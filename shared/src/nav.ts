import { z } from 'zod';
import { Attachment } from './attachments';

/**
 * Navigation data (wave 5, batch E): starred spaces and items (D1, per person) and the attachments of a whole space
 * (the Attachments tab). Saved filter sharing extends `SavedFilter` in domain.ts.
 */

export const StarKind = z.enum(['space', 'item']);
export type StarKind = z.infer<typeof StarKind>;

export const Star = z.object({
	kind: StarKind,
	/** Space id for a space, issue node id for an item. */
	targetId: z.string().min(1).max(100),
	spaceId: z.string(),
	/** Item key (items only), as the person saw it when starring. */
	key: z.string().max(60).nullable(),
	/** Item title or space name when starring; the person's own copy, refreshed when they star again. */
	title: z.string().max(300).nullable(),
	createdAt: z.string()
});
export type Star = z.infer<typeof Star>;

/** At most this many stars per person. */
export const MAX_STARS = 200;

export const StarInput = z.object({
	kind: StarKind,
	targetId: z.string().min(1).max(100),
	spaceId: z.string().min(1).max(100),
	key: z.string().max(60).nullable().optional(),
	title: z.string().max(300).nullable().optional()
});

/** An attachment of some item in the space, with where it belongs (the app joins it with the loaded items). */
export const SpaceAttachment = Attachment.extend({ repo: z.string(), number: z.number().int().positive() });
export type SpaceAttachment = z.infer<typeof SpaceAttachment>;

/** GitHub login: letters, digits and single dashes, 1 to 39 characters. */
export const Login = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'Not a GitHub login');
/** A filter can be shared with at most this many people. */
export const MAX_FILTER_SHARES = 25;

const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };

export const navRouteShapes = {
	'GET /me/stars': r({ response: z.object({ stars: z.array(Star) }) }),
	'PUT /me/stars': r({ body: StarInput, response: Star }),
	'DELETE /me/stars': r({ body: z.object({ kind: StarKind, targetId: z.string().min(1).max(100) }), response: z.null() }),
	'GET /spaces/:sid/attachments': r({
		params: z.object({ sid: z.string() }),
		// partial: a repository's file list was cut short by GitHub, or more than 10 repositories are linked.
		response: z.object({ attachments: z.array(SpaceAttachment), partial: z.boolean() })
	})
};
