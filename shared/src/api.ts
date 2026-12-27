import { z } from 'zod';
import {
	Comment,
	Component,
	IsoDate,
	Item,
	ItemDetail,
	Label,
	Me,
	Notification,
	NotificationPrefs,
	Priority,
	Repo,
	SavedFilter,
	Space,
	SpaceConfig,
	SpaceDetail,
	Sprint,
	StatusOption,
	User,
	Version,
	WorkType
} from './domain';
import { Attachment, ATTACHMENT_FILE_RE, UploadedAttachment } from './attachments';
import { COVER_COLORS, COVER_FILE_RE, COVER_GRADIENTS } from './cover';
import { CustomField, CustomKind, IsoDateTime } from './domain';
import { reportRouteShapes } from './reports/history';
import { dashboardRouteShapes } from './reports/dashboards';
import { emailRouteShapes } from './email';
import { notifyRuleRouteShapes } from './notifyRules';
import { templateRouteShapes } from './templates';
import { Login, MAX_FILTER_SHARES, navRouteShapes } from './nav';
import { orgTypeRouteShapes } from './orgTypes';
import { automationRuleRouteShapes } from './automationRules';
import { mergeRouteShapes } from './merge';
import { worklogRouteShapes } from './worklog';
import { repoBoardRouteShapes } from './repoBoard';
import { ticketRouteShapes } from './tickets';

/**
 * The API contract: one entry per route in architecture.md's API tables (67, each method counted).
 * Paths are relative to `/api`. `params` are path params, `query` the search params,
 * `body` the JSON body, `response` the JSON body of a success (null for 204 and redirects).
 */

const none = z.object({}).strict();
const Ok = z.object({ ok: z.literal(true) });
const NoContent = z.null();
const Redirect = z.null();
const Sid = z.object({ sid: z.string() });

/** Automation screen state: consent (null = webhook automation off) and the newest log entries. */
export const AutomationState = z.object({
	actor: z.object({ login: z.string(), consentedAt: z.string() }).nullable(),
	log: z.array(z.object({ at: z.string(), event: z.string(), outcome: z.enum(['done', 'skipped']), detail: z.string() }))
});
export type AutomationState = z.infer<typeof AutomationState>;
const Iid = z.object({ iid: z.string() });
/** Saved filter fields a person sends; `viewers` and `editors` replace the share lists (owner only). */
const SavedFilterInput = SavedFilter.omit({ id: true, owner: true, access: true }).extend({
	viewers: z.array(Login).max(MAX_FILTER_SHARES).optional(),
	editors: z.array(Login).max(MAX_FILTER_SHARES).optional()
});
const FieldOptionInput = z.object({ id: z.string().optional(), name: z.string().min(1).max(100), color: z.string().optional() });
/** Settings of a field kind (shared/fieldKinds.ts): formula text, dependent dropdown tree, label choices. */
const FieldKindSettings = {
	formula: z.string().trim().max(300).optional(),
	tree: z.record(z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(60)).max(30)).optional(),
	choices: z.array(z.string().trim().min(1).max(50)).max(50).optional()
};
export const FieldInput = z.object({
	name: z.string().trim().min(1).max(100),
	dataType: z.enum(['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT']),
	options: z.array(FieldOptionInput).optional(),
	/** A field kind of our own; the GitHub field type then follows the kind (TEXT, or NUMBER for a formula). */
	kind: CustomKind.optional(),
	...FieldKindSettings
});
/**
 * `deletes`: ids of options to remove (their value is cleared on every item). An existing option that is neither in
 * `options` nor in `deletes` (added on github.com since the page loaded) is a 409, never a silent delete.
 */
export const FieldPatch = z.object({
	name: z.string().trim().min(1).max(100).optional(),
	options: z.array(FieldOptionInput).max(200).optional(),
	deletes: z.array(z.string().max(100)).max(200).default([]),
	...FieldKindSettings
});
const DevPull = z.object({
	id: z.string(),
	number: z.number().int(),
	title: z.string(),
	url: z.string(),
	state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
	isDraft: z.boolean(),
	repo: z.string(),
	/** Linked so that merging it closes the issue (closedByPullRequestsReferences or "fixes #n"). */
	closes: z.boolean()
});
export const Development = z.object({
	pullRequests: z.array(DevPull),
	branches: z.array(z.object({ name: z.string(), repo: z.string(), url: z.string() }))
});
export type Development = z.infer<typeof Development>;
const Cid = z.object({ cid: z.string() });
const Cursor = z.object({ cursor: z.string().optional() });
const Paged = <T extends z.ZodTypeAny>(t: T) => z.object({ items: z.array(t), cursor: z.string().nullable() });

export const FieldName = z.enum(['status', 'priority', 'sprint', 'points', 'due']);
export type FieldName = z.infer<typeof FieldName>;

/** One field write. `value` null clears the field. */
export const CoverChoiceSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('image'), id: z.string().regex(COVER_FILE_RE) }),
	z.object({ kind: z.literal('color'), color: z.enum([...COVER_COLORS, ...COVER_GRADIENTS]) }),
	z.object({ kind: z.literal('none') })
]);

export const FieldWrite = z.discriminatedUnion('field', [
	z.object({ field: z.literal('status'), value: z.string().nullable() }),
	z.object({ field: z.literal('priority'), value: z.string().nullable() }),
	z.object({ field: z.literal('sprint'), value: z.string().nullable() }),
	z.object({ field: z.literal('points'), value: z.number().nullable() }),
	z.object({ field: z.literal('due'), value: IsoDate.nullable() })
]);
export type FieldWrite = z.infer<typeof FieldWrite>;

/** What the transition screen collected for a move with required fields (workflow rules, shared/src/workflow.ts). */
export const TransitionInputSchema = z.object({
	resolution: z.enum(['completed', 'not_planned']).optional(),
	comment: z.string().max(65536).optional(),
	assignee: z.string().max(39).optional()
});

export const StepLog = z.array(
	z.object({ step: z.string(), status: z.enum(['done', 'skipped', 'failed', 'pending']), detail: z.string().optional() })
);

export const BatchOp = z.discriminatedUnion('op', [
	z.object({ op: z.literal('field'), itemId: z.string(), write: FieldWrite }),
	z.object({ op: z.literal('rank'), itemId: z.string(), afterItemId: z.string().nullable() }),
	// REV-25: at most 10 names per list (each removed label is one GitHub call).
	z.object({ op: z.literal('labels'), itemId: z.string(), add: z.array(z.string()).max(10).default([]), remove: z.array(z.string()).max(10).default([]) }),
	z.object({ op: z.literal('assignees'), itemId: z.string(), add: z.array(z.string()).max(10).default([]), remove: z.array(z.string()).max(10).default([]) }),
	// Move to another space: transfer the issue to `repoId` (linked to space `toSid`) and add it to that space's Project.
	// Optional mapping (single-item move): the status to start in (an option id of the target space) and the
	// work type to set there when the item's type does not exist in the target space.
	z.object({ op: z.literal('transfer'), itemId: z.string(), toSid: z.string(), repoId: z.string(), statusId: z.string().max(100).optional(), type: z.string().max(100).optional() })
]);
export type BatchOp = z.infer<typeof BatchOp>;

export const StatusInput = StatusOption.extend({ id: z.string().optional() });
export const PriorityInput = Priority.extend({ id: z.string().optional() });

export const SearchResult = z.object({ spaceId: z.string(), spaceKey: z.string(), item: Item });

export const PushSubscriptionInput = z.object({
	endpoint: z.string().url(),
	keys: z.object({ p256dh: z.string(), auth: z.string() }),
	deviceLabel: z.string().optional()
});

type RouteDef = {
	params: z.ZodTypeAny;
	query: z.ZodTypeAny;
	body: z.ZodTypeAny;
	response: z.ZodTypeAny;
};
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: {
	params?: P;
	query?: Q;
	body?: B;
	response: R;
}) =>
	({
		params: (d.params ?? none) as P,
		query: (d.query ?? none) as Q,
		body: (d.body ?? none) as B,
		response: d.response
	}) satisfies RouteDef;

export const routes = {
	/* ---- auth (6) ---- */
	// chooseRepos: this copy also offers a sign-in limited to repositories the person picks on GitHub (a GitHub App).
	'GET /auth/options': r({ response: z.object({ chooseRepos: z.boolean() }) }),
	// via=app: that sign-in; anything else is the OAuth app.
	'GET /auth/login': r({ query: z.object({ next: z.string().optional(), via: z.string().max(10).optional() }), response: Redirect }),
	// error: GitHub sends `error=access_denied` (no code) when the user cancels (REV-33).
	'GET /auth/callback': r({ query: z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }), response: Redirect }),
	'POST /auth/logout': r({ response: NoContent }),
	'GET /me': r({ response: Me }),
	'DELETE /me': r({ body: z.object({ confirm: z.literal(true) }), response: NoContent }),

	/* ---- spaces and settings (21) ---- */
	'GET /spaces': r({ response: z.object({ spaces: z.array(Space) }) }),
	'GET /repos': r({ query: z.object({ q: z.string().optional(), owner: z.string().optional() }), response: z.object({ repos: z.array(Repo) }) }),
	'POST /spaces': r({
		body: z.object({
			name: z.string().min(1),
			key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/),
			owner: z.string(),
			repoIds: z.array(z.string()).min(1).max(10), // REV-24: one link call per repo, and ProjectF reads 20
			template: z.enum(['scrum', 'kanban']),
			// A built-in (`builtin:scrum`, `builtin:kanban`, `builtin:bugs`) or saved space template; its board type wins over `template`.
			templateId: z.string().max(64).optional(),
			spaceId: z.string().optional() // resume a half-finished create
		}),
		response: z.object({ space: Space.nullable(), steps: StepLog, spaceId: z.string() })
	}),
	'POST /spaces/adopt': r({ body: z.object({ projectId: z.string(), key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/) }), response: z.object({ space: Space }) }),
	'GET /spaces/:sid': r({ params: Sid, response: SpaceDetail }),
	'PATCH /spaces/:sid/config': r({ params: Sid, body: z.object({ rev: z.number().int(), patch: SpaceConfig.partial().omit({ v: true, rev: true, covers: true }) }), response: z.object({ config: SpaceConfig }) }),
	// Removes the space from the app only: our README config block and D1 rows. The GitHub Project and issues stay.
	'DELETE /spaces/:sid': r({ params: Sid, response: NoContent }),
	// Automation screen: who webhook automation acts as (consent), and the recent automation log.
	'GET /spaces/:sid/automation': r({ params: Sid, response: AutomationState }),
	// The signed-in space admin agrees that automation from GitHub events acts with their own GitHub account.
	'PUT /spaces/:sid/automation/actor': r({ params: Sid, response: AutomationState }),
	// Turns webhook automation off (the consenting person or a space admin).
	'DELETE /spaces/:sid/automation/actor': r({ params: Sid, response: AutomationState }),
	// Fields screen: create, rename (and edit single select options, ids kept) and delete GitHub Project custom fields.
	'POST /spaces/:sid/fields': r({ params: Sid, body: FieldInput, response: CustomField }),
	'PATCH /spaces/:sid/fields/:fid': r({ params: z.object({ sid: z.string(), fid: z.string() }), body: FieldPatch, response: CustomField }),
	'DELETE /spaces/:sid/fields/:fid': r({ params: z.object({ sid: z.string(), fid: z.string() }), response: NoContent }),
	// Space admins only. Repos must belong to the Project's owner (GitHub links only those). At most 20: ProjectF reads 20.
	'PUT /spaces/:sid/repos': r({ params: Sid, body: z.object({ repoIds: z.array(z.string()).min(1).max(20) }), response: z.object({ repos: z.array(Repo) }) }),
	'PUT /spaces/:sid/statuses': r({
		params: Sid,
		// cursor: send back the `cursor` of the previous answer while pendingMoves > 0 (the scan continues from there).
		body: z.object({ options: z.array(StatusInput).min(1), moves: z.record(z.string(), z.string()).default({}), cursor: z.string().optional() }),
		response: z.object({ statuses: z.array(StatusOption), pendingMoves: z.number().int().default(0), cursor: z.string().nullable().optional() })
	}),
	// deletes: ids of priorities to remove (REV-08). An existing priority that is neither in `options` nor in `deletes` is a 409.
	'PUT /spaces/:sid/priorities': r({
		params: Sid,
		body: z.object({ options: z.array(PriorityInput).min(1), deletes: z.array(z.string()).default([]) }),
		response: z.object({ priorities: z.array(Priority) })
	}),
	'GET /spaces/:sid/labels': r({ params: Sid, response: z.object({ labels: z.array(Label) }) }),
	'PUT /spaces/:sid/labels': r({
		params: Sid,
		body: z.object({
			ops: z.array(
				z.discriminatedUnion('op', [
					// `color` is optional: the server picks one that differs from the space's existing labels.
					z.object({ op: z.literal('create'), name: z.string(), color: z.string().optional(), description: z.string().optional() }),
					z.object({ op: z.literal('rename'), name: z.string(), newName: z.string(), color: z.string().optional() }),
					z.object({ op: z.literal('delete'), name: z.string() })
				])
			)
		}),
		response: z.object({ labels: z.array(Label) })
	}),
	'GET /spaces/:sid/work-types': r({ params: Sid, response: z.object({ workTypes: z.array(WorkType), mode: z.enum(['native', 'label', 'hybrid']) }) }),
	'GET /spaces/:sid/components': r({ params: Sid, response: z.object({ components: z.array(Component) }) }),
	'POST /spaces/:sid/components': r({ params: Sid, body: Component, response: Component }),
	'PATCH /spaces/:sid/components': r({ params: Sid, body: Component.partial().extend({ name: z.string(), newName: z.string().optional() }), response: Component }),
	'DELETE /spaces/:sid/components': r({ params: Sid, body: z.object({ name: z.string() }), response: NoContent }),
	'GET /spaces/:sid/versions': r({ params: Sid, response: z.object({ versions: z.array(Version) }) }),
	'POST /spaces/:sid/versions': r({
		params: Sid,
		body: z.object({ title: z.string().min(1), description: z.string().optional(), dueOn: IsoDate.nullable().optional() }),
		response: Version
	}),
	'PATCH /spaces/:sid/versions': r({
		params: Sid,
		body: z.object({ title: z.string(), newTitle: z.string().optional(), description: z.string().optional(), dueOn: IsoDate.nullable().optional(), state: z.enum(['open', 'closed']).optional() }),
		response: Version
	}),
	'DELETE /spaces/:sid/versions': r({ params: Sid, body: z.object({ title: z.string() }), response: NoContent }),
	'GET /spaces/:sid/members': r({ params: Sid, query: z.object({ q: z.string().optional() }), response: z.object({ users: z.array(User) }) }),

	/* ---- work items (23) ---- */
	// ids: comma-separated issue node ids (at most 100): only those items, positions -1 (REV-13).
	'GET /spaces/:sid/items': r({ params: Sid, query: Cursor.extend({ ids: z.string().optional() }), response: Paged(Item) }),
	/**
	 * Cheap poll (REV-04): issue ids updated on GitHub since `since` (one GitHub call). `full` means
	 * something changed that ids cannot describe (a Project field edit, too many changes): refetch the list.
	 * Pass `now` back as the next `since`.
	 */
	'GET /spaces/:sid/changes': r({
		params: Sid,
		query: z.object({ since: z.string().datetime({ offset: true }) }),
		response: z.object({ ids: z.array(z.string()), full: z.boolean(), now: z.string() })
	}),
	'POST /spaces/:sid/items': r({
		params: Sid,
		body: z.object({
			repo: z.string(), // repo node id
			type: z.string().nullable().optional(),
			title: z.string().min(1).max(256),
			body: z.string().default(''),
			fields: z.array(FieldWrite).default([]),
			assignees: z.array(z.string()).optional(),
			labels: z.array(z.string()).optional(),
			parentId: z.string().nullable().optional(),
			afterItemId: z.string().nullable().optional(),
			clientRequestId: z.string().uuid()
		}),
		response: Item
	}),
	/** One item by repo and issue number (shared links). `repo`: repo node id or name; default: the space's default repo. */
	'GET /spaces/:sid/items/by-number/:n': r({
		params: z.object({ sid: z.string(), n: z.coerce.number().int().positive() }),
		query: z.object({ repo: z.string().optional() }),
		response: ItemDetail
	}),
	'GET /items/:iid': r({ params: Iid, query: z.object({ sid: z.string() }), response: ItemDetail }),
	'PATCH /items/:iid': r({
		params: Iid,
		body: z.object({
			sid: z.string(),
			title: z.string().min(1).max(256).optional(),
			body: z.string().optional(),
			assignees: z.array(z.string()).optional(), // logins, replaces the set
			labels: z.array(z.string()).optional(), // names, replaces the set
			milestone: z.string().nullable().optional(), // version title
			type: z.string().nullable().optional()
		}),
		response: Item
	}),
	'PATCH /items/:iid/fields': r({ params: Iid, body: z.object({ sid: z.string(), transition: TransitionInputSchema.optional() }).and(FieldWrite), response: Item }),
	'POST /items/:iid/rank': r({
		params: Iid,
		body: z.object({ sid: z.string(), afterItemId: z.string().nullable(), statusOptionId: z.string().optional(), transition: TransitionInputSchema.optional() }),
		response: Item
	}),
	'POST /items/:iid/children': r({ params: Iid, body: z.object({ sid: z.string(), childId: z.string() }), response: Ok }),
	'DELETE /items/:iid/children/:cid': r({ params: z.object({ iid: z.string(), cid: z.string() }), query: z.object({ sid: z.string() }), response: Ok }),
	'POST /items/:iid/blocked-by': r({ params: Iid, body: z.object({ sid: z.string(), issueId: z.string() }), response: Ok }),
	'DELETE /items/:iid/blocked-by': r({ params: Iid, body: z.object({ sid: z.string(), issueId: z.string() }), response: Ok }),
	'POST /items/:iid/relates': r({ params: Iid, body: z.object({ sid: z.string(), issueId: z.string() }), response: Ok }),
	'POST /items/:iid/close': r({
		params: Iid,
		body: z.object({ sid: z.string(), reason: z.enum(['completed', 'not_planned', 'duplicate']), duplicateOf: z.string().optional() }),
		response: Item
	}),
	'POST /items/:iid/transfer': r({ params: Iid, body: z.object({ sid: z.string(), repoId: z.string() }), response: Item }),
	'DELETE /items/:iid': r({ params: Iid, query: z.object({ sid: z.string() }), response: NoContent }),
	'GET /items/:iid/comments': r({ params: Iid, query: Cursor, response: Paged(Comment) }),
	'POST /items/:iid/comments': r({ params: Iid, body: z.object({ sid: z.string(), body: z.string().min(1) }), response: Comment }),
	// `sid` and `itemId` are optional; when sent, the Worker sends a `comments` live hint.
	'PATCH /comments/:cid': r({ params: Cid, body: z.object({ body: z.string().min(1), sid: z.string().optional(), itemId: z.string().optional() }), response: Comment }),
	'DELETE /comments/:cid': r({ params: Cid, query: z.object({ sid: z.string().optional(), itemId: z.string().optional() }), response: NoContent }),
	'POST /comments/:cid/reactions': r({
		params: Cid,
		body: z.object({ content: z.enum(['THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES']) }),
		response: Ok
	}),
	/** Removes the signed-in user's reaction. */
	'DELETE /comments/:cid/reactions': r({
		params: Cid,
		query: z.object({ content: z.enum(['THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES']) }),
		response: Ok
	}),
	/* ---- attachments (4), files on the repo's `boardapp-attachments` branch (shared/src/attachments.ts) ---- */
	// Raw body (the file bytes) or multipart/form-data with a `file` field; `name` is required for a raw body.
	// The type comes from the name; HTML, SVG, XML, scripts and executables are refused (extension, claimed type and content).
	'POST /items/:iid/attachments': r({ params: Iid, query: z.object({ name: z.string().max(255).optional(), sid: z.string().optional() }), body: z.unknown(), response: UploadedAttachment }),
	/** `cover`: the card cover picked for the item (hidden marker in the issue body, shared/src/cover.ts); null when none was picked. */
	'GET /items/:iid/attachments': r({ params: Iid, response: z.object({ attachments: z.array(Attachment) }) }),
	/** Pick a card cover (null: back to the first image). Writers; kept in the space settings (`covers`). */
	'PUT /items/:iid/cover': r({ params: Iid, body: z.object({ sid: z.string(), cover: CoverChoiceSchema.nullable() }), response: z.object({ rev: z.number().int(), covers: z.record(z.string(), z.string()) }) }),
	// Development panel: pull requests that close or mention the issue, and branches linked to it (GitHub data).
	'GET /items/:iid/development': r({ params: Iid, response: Development }),
	// GitHub Project fields the space did not create (text, number, date, single select, iteration).
	'GET /spaces/:sid/custom-fields': r({ params: Sid, response: z.object({ fields: z.array(CustomField) }) }),
	// Sets (or with null clears) one custom field value; date as YYYY-MM-DD, single select as option id, iteration as iteration id.
	// Start date: a Project date field "Start date", created on first use; null clears.
	'PUT /items/:iid/start-date': r({ params: Iid, body: z.object({ sid: z.string(), date: IsoDate.nullable() }), response: Item }),
	'PUT /items/:iid/custom/:fid': r({
		params: z.object({ iid: z.string(), fid: z.string() }),
		body: z.object({ sid: z.string(), value: z.union([z.string().max(1024), z.number()]).nullable() }),
		response: Item
	}),
	// Archive (hide from board and backlog, keep the issue) and restore a work item: archiveProjectV2Item / unarchiveProjectV2Item.
	'POST /items/:iid/archive': r({ params: Iid, body: z.object({ sid: z.string() }), response: Ok }),
	'DELETE /items/:iid/archive': r({ params: Iid, query: z.object({ sid: z.string() }), response: Ok }),
	'GET /spaces/:sid/archived': r({ params: Sid, response: z.object({ items: z.array(Item) }) }),
	// Watchers (people signed in to the app who watch the item) and votes (+1 reactions on the issue).
	'GET /items/:iid/social': r({
		params: Iid,
		query: z.object({ sid: z.string() }),
		response: z.object({ watchers: z.array(User), votes: z.number().int(), voted: z.boolean() })
	}),
	'PUT /items/:iid/vote': r({ params: Iid, response: Ok }),
	// Presence: heartbeat while the item is open (leave: true when it closes); returns who has it open now.
	'PUT /items/:iid/presence': r({ params: Iid, body: z.object({ sid: z.string(), leave: z.boolean().optional() }), response: z.object({ viewers: z.array(User) }) }),
	'DELETE /items/:iid/vote': r({ params: Iid, response: Ok }),
	// Add or remove another person as a watcher (needs write access; they must have signed in to the app once).
	'PUT /items/:iid/watchers': r({ params: Iid, body: z.object({ sid: z.string(), login: z.string().min(1).max(39) }), response: Ok }),
	'DELETE /items/:iid/watchers': r({ params: Iid, body: z.object({ sid: z.string(), login: z.string().min(1).max(39) }), response: Ok }),
	// Deployments panel: GitHub deployments of the linked pull requests' latest commits, newest first.
	'GET /items/:iid/deployments': r({
		params: Iid,
		response: z.object({
			deployments: z.array(
				z.object({ id: z.string(), environment: z.string(), state: z.string(), createdAt: z.string(), url: z.string().nullable(), pr: z.number().int() })
			)
		})
	}),
	// Creates a branch linked to the issue (GitHub createLinkedBranch) from the repository's default branch.
	'POST /items/:iid/branch': r({
		params: Iid,
		body: z.object({ name: z.string().min(1).max(200).regex(/^[\w./-]+$/) }),
		response: z.object({ name: z.string(), repo: z.string(), url: z.string() })
	}),
	'DELETE /items/:iid/attachments/:id': r({ params: z.object({ iid: z.string(), id: z.string().regex(ATTACHMENT_FILE_RE) }), response: NoContent }),
	// Streams the file (not JSON). Content-Type from the extension; inline for images and video, attachment otherwise.
	'GET /attachments/:owner/:repo/:n/:file': r({
		params: z.object({ owner: z.string().regex(/^(?!\.{1,2}$)[\w.-]{1,100}$/), repo: z.string().regex(/^(?!\.{1,2}$)[\w.-]{1,100}$/), n: z.coerce.number().int().positive(), file: z.string().regex(ATTACHMENT_FILE_RE) }),
		// download=1: Content-Disposition attachment (a real download with the original name).
		query: z.object({ download: z.enum(['0', '1']).optional() }),
		response: z.null()
	}),
	'PUT /items/:iid/watch': r({ params: Iid, body: z.object({ sid: z.string() }), response: Ok }),
	'DELETE /items/:iid/watch': r({ params: Iid, response: Ok }),
	'POST /batch': r({
		// notify: false skips boardapp's own in-app, push and email notices for this batch (GitHub's own still go out).
		body: z.object({ sid: z.string(), ops: z.array(BatchOp).min(1).max(10), notify: z.boolean().optional() }),
		response: z.object({
			results: z.array(z.object({ ok: z.boolean(), item: Item.optional(), error: z.string().optional() })),
			retryAfter: z.number().optional()
		})
	}),
	'POST /markdown': r({ body: z.object({ text: z.string(), repo: z.string().optional() }), response: z.object({ html: z.string() }) }),

	/* ---- sprints (5) ---- */
	'POST /spaces/:sid/sprints': r({
		params: Sid,
		body: z.object({ name: z.string().min(1), start: IsoDate, duration: z.number().int().positive() }),
		response: Sprint
	}),
	'PATCH /spaces/:sid/sprints/:spid': r({
		params: z.object({ sid: z.string(), spid: z.string() }),
		body: z.object({
			name: z.string().optional(),
			start: IsoDate.optional(),
			end: IsoDate.optional(),
			goal: z.string().nullable().optional(),
			/** Config only (GitHub iterations stay): reopen a completed sprint ('active'), order of future sprints, hide a completed sprint. */
			state: z.literal('active').optional(),
			order: z.number().optional(),
			hidden: z.boolean().optional(),
			/** Start and complete automatically at these times (needs the space's automation account). */
			auto: z.boolean().optional(),
			startAt: IsoDateTime.nullable().optional(),
			endAt: IsoDateTime.nullable().optional()
		}),
		response: Sprint
	}),
	'DELETE /spaces/:sid/sprints/:spid': r({ params: z.object({ sid: z.string(), spid: z.string() }), response: NoContent }),
	'POST /spaces/:sid/sprints/:spid/start': r({
		params: z.object({ sid: z.string(), spid: z.string() }),
		body: z.object({
			name: z.string().min(1),
			start: IsoDate,
			end: IsoDate,
			goal: z.string().nullable().optional(),
			/** Complete automatically at `endAt`. */
			auto: z.boolean().optional(),
			startAt: IsoDateTime.nullable().optional(),
			endAt: IsoDateTime.nullable().optional()
		}),
		response: Sprint
	}),
	'POST /spaces/:sid/sprints/:spid/complete': r({
		params: z.object({ sid: z.string(), spid: z.string() }),
		// destination: a future sprint id, 'new' or 'backlog'. When the answer has a `cursor`, the scan is not finished and the
		// sprint is still active: move `openItemIds`, then call again with `cursor` and destination = target ?? 'backlog'.
		body: z.object({ destination: z.union([z.literal('backlog'), z.literal('new'), z.string()]), cursor: z.string().optional() }),
		response: z.object({ openItemIds: z.array(z.string()), target: z.string().nullable(), sprint: Sprint, cursor: z.string().nullable().optional() })
	}),

	/* ---- search, filters, notifications, live (13) ---- */
	'GET /search': r({
		query: z.object({ q: z.string(), spaces: z.string().optional(), cursor: z.string().optional() }), // spaces: comma-separated ids
		response: z.object({ results: z.array(SearchResult), cursor: z.string().nullable(), partial: z.boolean() })
	}),
	'GET /filters': r({ response: z.object({ filters: z.array(SavedFilter) }) }),
	'POST /filters': r({ body: SavedFilterInput.partial({ starred: true }), response: SavedFilter }),
	// The owner may change everything; an editor only name, description and query (403 otherwise); a viewer nothing.
	'PATCH /filters': r({ body: SavedFilterInput.partial().extend({ id: z.string() }), response: SavedFilter }),
	'DELETE /filters': r({ body: z.object({ id: z.string() }), response: NoContent }),
	'GET /notifications': r({ query: Cursor, response: z.object({ items: z.array(Notification), cursor: z.string().nullable(), unread: z.number().int() }) }),
	'POST /notifications/read': r({ body: z.object({ ids: z.array(z.string()).optional(), all: z.boolean().optional() }), response: Ok }),
	'GET /me/notification-prefs': r({ response: NotificationPrefs }),
	'PUT /me/notification-prefs': r({ body: NotificationPrefs, response: NotificationPrefs }),
	'POST /push/subscriptions': r({ body: PushSubscriptionInput, response: Ok }),
	'GET /push/vapid-key': r({ response: z.object({ publicKey: z.string().nullable() }) }), // null when push is not configured
	'DELETE /push/subscriptions': r({ body: z.object({ endpoint: z.string() }), response: Ok }),
	'GET /spaces/:sid/live': r({ params: Sid, response: z.null() }), // WebSocket upgrade; messages are LiveHint
	'POST /webhooks/github': r({ body: z.unknown(), response: z.object({ accepted: z.boolean() }) }),
	...reportRouteShapes,
	...dashboardRouteShapes,
	...emailRouteShapes,
	...notifyRuleRouteShapes,
	...templateRouteShapes,
	...orgTypeRouteShapes,
	...automationRuleRouteShapes,
	...navRouteShapes,
	// Bulk merge (row 110): plan with dryRun, then one step per request (see merge.ts).
	...mergeRouteShapes,
	...worklogRouteShapes,
	// Repository boards: any repository's issues as a board, without a space (repoBoard.ts).
	...repoBoardRouteShapes,

	/* ---- customer tickets, optional (11, tickets.ts) ---- */
	...ticketRouteShapes
} as const;

export type Routes = typeof routes;
export type RouteKey = keyof Routes;
export type RouteParams<K extends RouteKey> = z.input<Routes[K]['params']>;
export type RouteQuery<K extends RouteKey> = z.input<Routes[K]['query']>;
export type RouteBody<K extends RouteKey> = z.input<Routes[K]['body']>;
export type RouteResponse<K extends RouteKey> = z.output<Routes[K]['response']>;

/** Fill `:name` params into a path. */
export function buildPath(path: string, params: Record<string, string> = {}): string {
	return path.replace(/:([a-zA-Z]+)/g, (_, name: string) => {
		const v = params[name];
		if (v === undefined) throw new Error(`missing path param ${name}`);
		return encodeURIComponent(v);
	});
}

export class ApiRequestError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
		public retryAfter?: number,
		public details?: unknown
	) {
		super(message);
		this.name = 'ApiRequestError';
	}
}

type HasKeys<T> = keyof T extends never ? false : true;
type Opts<K extends RouteKey> = (HasKeys<RouteParams<K>> extends true ? { params: RouteParams<K> } : { params?: undefined }) & {
	query?: RouteQuery<K>;
	body?: RouteBody<K>;
	signal?: AbortSignal;
};

export interface ApiClientOptions {
	base?: string; // default '/api'
	headers?: Record<string, string>;
	/** Validate responses with zod (off by default to save time in the browser). */
	validate?: boolean;
}

/**
 * Typed client: `api('GET /spaces/:sid/items', { params: { sid }, query: { cursor } })`.
 * Mutating requests carry `X-Boardapp: 1`. Errors throw ApiRequestError.
 */
export function createApiClient(fetchImpl: typeof fetch, opts: ApiClientOptions = {}) {
	const base = opts.base ?? '/api';
	return async function api<K extends RouteKey>(key: K, o?: Opts<K>): Promise<RouteResponse<K>> {
		const sp = key.indexOf(' ');
		const method = key.slice(0, sp);
		const path = key.slice(sp + 1);
		let url = base + buildPath(path, (o?.params ?? {}) as Record<string, string>);
		const q = o?.query as Record<string, unknown> | undefined;
		if (q) {
			const usp = new URLSearchParams();
			for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) usp.set(k, String(v));
			const s = usp.toString();
			if (s) url += '?' + s;
		}
		const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
		const mutating = method !== 'GET' && method !== 'HEAD';
		if (mutating) headers['x-boardapp'] = '1';
		let body: string | undefined;
		if (o?.body !== undefined) {
			headers['content-type'] = 'application/json';
			body = JSON.stringify(o.body);
		}
		// `credentials` is cast because the Workers RequestInit type lacks it (this file is also typechecked there).
		const init = { method, headers, body, signal: o?.signal, credentials: 'include' } as RequestInit;
		const res = await fetchImpl(url, init);
		if (!res.ok) {
			let code = 'http_' + res.status;
			let message = res.statusText;
			let retryAfter: number | undefined;
			let details: unknown;
			try {
				const j = (await res.json()) as { error?: { code?: string; message?: string; retryAfter?: number; details?: unknown } };
				if (j.error) {
					code = j.error.code ?? code;
					message = j.error.message ?? message;
					retryAfter = j.error.retryAfter;
					details = j.error.details;
				}
			} catch {
				/* not JSON */
			}
			throw new ApiRequestError(res.status, code, message, retryAfter, details);
		}
		if (res.status === 204) return null as RouteResponse<K>;
		const data: unknown = await res.json();
		if (opts.validate) return routes[key].response.parse(data) as RouteResponse<K>;
		return data as RouteResponse<K>;
	};
}
export type ApiClient = ReturnType<typeof createApiClient>;
