import { z } from 'zod';
import { COVER_VALUE_RE, MAX_COVERS } from './cover';

/** Domain types shared by the Worker and the app. Work data comes from GitHub. */

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
export const IsoDateTime = z.string();

export const User = z.object({
	id: z.string().optional(), // our D1 id (only for the signed-in user)
	nodeId: z.string().optional(), // GitHub node id
	login: z.string(),
	name: z.string().nullable().optional(),
	avatarUrl: z.string().nullable().optional(),
	/** Members list only: false for people who can be @mentioned but not assigned (no repo access). */
	assignable: z.boolean().optional()
});
export type User = z.infer<typeof User>;

export const Me = z.object({
	user: User.extend({ id: z.string() }),
	scopes: z.array(z.string()),
	orgs: z.array(z.object({ login: z.string(), avatarUrl: z.string().nullable().optional(), blocksApp: z.boolean() })),
	/** chosenRepos: signed in with the GitHub App, which reaches only the repositories picked at `installUrl`. */
	access: z.object({ chosenRepos: z.boolean(), installUrl: z.string().nullable() }),
	/** This copy of boardapp has customer tickets turned on (TICKETS=on). */
	tickets: z.boolean()
});
export type Me = z.infer<typeof Me>;

export const StatusCategory = z.enum(['todo', 'inprogress', 'done']);
export type StatusCategory = z.infer<typeof StatusCategory>;

/** A single-select option of a Project field. `id` is GitHub's option id (absent for a new option). */
export const StatusOption = z.object({
	id: z.string(),
	name: z.string().min(1),
	color: z.string(), // GitHub ProjectV2SingleSelectFieldOptionColor: GRAY, BLUE, GREEN, YELLOW, ORANGE, RED, PINK, PURPLE
	description: z.string().optional(),
	category: StatusCategory
});
export type StatusOption = z.infer<typeof StatusOption>;

export const Priority = z.object({
	id: z.string(),
	name: z.string().min(1),
	color: z.string(),
	description: z.string().optional()
});
export type Priority = z.infer<typeof Priority>;

export const WorkType = z.object({
	id: z.string(), // issue type node id, or `label:<name>` in label fallback mode
	name: z.string(),
	color: z.string().nullable().optional(),
	description: z.string().nullable().optional(),
	level: z.number().int(), // 1 epic, 0 standard, -1 subtask
	source: z.enum(['native', 'label'])
});
export type WorkType = z.infer<typeof WorkType>;

export const Label = z.object({
	name: z.string(),
	color: z.string(),
	description: z.string().nullable().optional()
});
export type Label = z.infer<typeof Label>;

export const Repo = z.object({
	id: z.string(), // node id
	owner: z.string(),
	name: z.string(),
	fullName: z.string(),
	private: z.boolean(),
	viewerPermission: z.enum(['READ', 'TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN']).nullable().optional(),
	hasIssueTypes: z.boolean().optional(),
	webhookId: z.number().int().nullable().optional()
});
export type Repo = z.infer<typeof Repo>;

/** Fix version: milestones with the same title across the linked repos. */
export const Version = z.object({
	title: z.string(),
	description: z.string().nullable().optional(),
	dueOn: IsoDate.nullable().optional(),
	state: z.enum(['open', 'closed']), // closed = released
	milestones: z.array(z.object({ repoId: z.string(), number: z.number().int(), id: z.string() })).default([])
});
export type Version = z.infer<typeof Version>;
export const Milestone = Version;
export type Milestone = Version;

export const SprintState = z.enum(['future', 'active', 'closed']);
export type SprintState = z.infer<typeof SprintState>;

export const Sprint = z.object({
	id: z.string(), // iteration id
	title: z.string(),
	startDate: IsoDate,
	duration: z.number().int().positive(), // days
	state: SprintState,
	goal: z.string().nullable().optional(),
	completedAt: IsoDateTime.nullable().optional(),
	/** Start at `startAt` and complete at `endAt` automatically (hourly cron, as the space's automation account). */
	auto: z.boolean().optional(),
	/** Start and end times (the GitHub iteration holds only dates). */
	startAt: IsoDateTime.nullable().optional(),
	endAt: IsoDateTime.nullable().optional(),
	/** Commitment: what the sprint held when it started. */
	committed: z.object({ points: z.number(), count: z.number().int() }).nullable().optional()
});
export type Sprint = z.infer<typeof Sprint>;

export const Component = z.object({
	name: z.string(), // label is `component:<name>`
	description: z.string().nullable().optional(),
	lead: z.string().nullable().optional(),
	defaultAssignee: z.string().nullable().optional()
});
export type Component = z.infer<typeof Component>;

/* ---------- space config (the README block) ---------- */

export const BoardColumn = z.object({
	name: z.string(),
	statuses: z.array(z.string()),
	min: z.number().int().nullable(),
	max: z.number().int().nullable()
});
export type BoardColumn = z.infer<typeof BoardColumn>;

export const CustomFilter = z.object({ id: z.string(), name: z.string(), query: z.string(), description: z.string().optional() });
export type CustomFilter = z.infer<typeof CustomFilter>;

/** Default card fields a board can hide (View settings). */
export const CARD_DEFAULT_FIELDS = ['labels', 'epic', 'due', 'subtasks', 'points', 'priority', 'assignee'] as const;
export const BoardView = z.object({
	/** fixed: every column has the same width; flex: columns share the board width. */
	columnSize: z.enum(['fixed', 'flex']).optional(),
	/** column: each column scrolls on its own; board: the whole board scrolls. */
	scroll: z.enum(['column', 'board']).optional(),
	hide: z.array(z.enum(CARD_DEFAULT_FIELDS)).max(CARD_DEFAULT_FIELDS.length).optional(),
	/** Filter part of the board URL (`a=me&type=Bug`), applied when the board opens without filters. */
	filter: z.string().max(1000).optional(),
	/** Swimlane grouping (a board LaneMode). */
	lanes: z.string().max(20).optional(),
	/** Collapsed column names. */
	collapsed: z.array(z.string().max(80)).max(30).optional()
});
export type BoardView = z.infer<typeof BoardView>;

export const Board = z.object({
	id: z.string(),
	name: z.string(),
	type: z.enum(['scrum', 'kanban']),
	filter: z.string(),
	columns: z.array(BoardColumn),
	swimlanes: z.object({
		by: z.enum(['none', 'assignee', 'epic', 'priority', 'query', 'subtask', 'type', 'label']),
		queries: z.array(z.object({ name: z.string(), query: z.string() })).optional()
	}),
	customFilters: z.array(CustomFilter),
	card: z.object({
		fields: z.array(z.string()),
		colorBy: z.enum(['none', 'type', 'priority', 'assignee', 'query']),
		colors: z.array(z.object({ query: z.string(), color: z.string() })).optional()
	}),
	estimation: z.enum(['points', 'count', 'none']),
	kanbanBacklog: z.boolean(),
	/** Kanban: done items closed more than this many days ago are hidden (default 14 when absent, 0 = never hide). */
	hideDoneAfterDays: z.number().int().min(0).nullable().optional(),
	/** Scrum: allow several active sprints at once; the board then shows a sprint picker. */
	parallelSprints: z.boolean().optional(),
	/** Dots on each card for the days it has spent in its current column (off when absent). */
	daysInColumn: z.boolean().optional(),
	/** The first image attachment shows as a cover on the card (off when absent). */
	cardCovers: z.boolean().optional(),
	/** The saved filter the board query was taken from (display only: `filter` holds the query itself). */
	filterSource: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
	/** The board's shared view (admins save it from the board): layout options and the starting filters, grouping and collapsed columns. */
	view: BoardView.optional()
});
export type Board = z.infer<typeof Board>;

export const WorkflowTransition = z.object({ from: z.string(), to: z.string(), name: z.string().optional() });

/** One transition rule (shared/src/workflow.ts `TransitionRule`). */
export const TransitionRuleSchema = z.object({
	id: z.string().max(40),
	from: z.string(),
	to: z.string(),
	types: z.array(z.string().max(60)).max(20).optional(),
	require: z.array(z.enum(['resolution', 'assignee', 'comment'])).optional(),
	assign: z.object({ kind: z.enum(['mover', 'reporter', 'user']), login: z.string().max(39).optional() }).nullable().optional(),
	allow: z.object({ roles: z.array(z.enum(['admin', 'maintain', 'write'])), users: z.array(z.string().max(39)).max(50) }).nullable().optional()
});

/** Working weekdays (0 = Sunday, by UTC day) and dates that never count (holidays). Used by reports and sprint day counts. */
export const WorkingDays = z.object({
	weekdays: z.array(z.number().int().min(0).max(6)).max(7),
	nonWorking: z.array(IsoDate).max(366)
});
export type WorkingDays = z.infer<typeof WorkingDays>;

/** One dashboard widget. `filters` use the report filter keys (sprint, type, assignee, status, priority, label). */
export const DashboardWidget = z.object({
	id: z.string().max(40),
	kind: z.enum(['tile', 'status', 'workload', 'created-resolved', 'flow', 'velocity', 'cycle', 'time-in-status', 'burndown', 'filter-results', 'two-d']),
	title: z.string().max(120).optional(),
	/** Grid columns the widget spans (1 to 3). */
	w: z.number().int().min(1).max(3),
	/** Tile widgets: which number. */
	tile: z.enum(['scope', 'created', 'completed', 'cycle', 'open']).optional(),
	range: z.enum(['this-sprint', 'last-sprint', '7d', '30d', '90d']).optional(),
	filters: z.record(z.string(), z.object({ op: z.enum(['=', '!=']), values: z.array(z.string().max(200)).max(50) })).optional(),
	/** Filter results: the query (copied from a saved filter) and that filter's name. */
	query: z.string().max(4000).optional(),
	filterName: z.string().max(120).optional(),
	/** Two-dimensional table: row and column fields. */
	x: z.enum(['assignee', 'status', 'priority', 'type', 'sprint', 'label']).optional(),
	y: z.enum(['assignee', 'status', 'priority', 'type', 'sprint', 'label']).optional(),
	/** Burndown: the sprint (absent = the active sprint). */
	sprintId: z.string().optional()
});
export type DashboardWidget = z.infer<typeof DashboardWidget>;

export const Dashboard = z.object({
	id: z.string().max(40),
	name: z.string().min(1).max(80),
	widgets: z.array(DashboardWidget).max(24)
});
export type Dashboard = z.infer<typeof Dashboard>;

/** List view format rule: colour a row, or one cell, when an item matches (app/src/lib/list/formatRules.ts). */
export const FormatRule = z.object({
	id: z.string().max(40),
	field: z.string().max(60),
	op: z.enum(['is', 'is_not', 'contains', 'empty', 'not_empty', 'gt', 'lt', 'before', 'after', 'overdue']),
	value: z.string().max(100).optional(),
	color: z.enum(['red', 'yellow', 'green', 'blue', 'purple', 'gray']),
	target: z.enum(['row', 'cell'])
});
export type FormatRule = z.infer<typeof FormatRule>;

/** The list view everyone in the space starts from (admins save it; people may keep their own in the browser). */
export const ListView = z.object({
	columns: z.array(z.string().max(60)).max(60),
	widths: z.record(z.string().max(60), z.number().int().min(40).max(1200)).optional(),
	sort: z.string().max(70).nullable().optional(),
	group: z.string().max(20).nullable().optional(),
	hideDone: z.boolean().optional(),
	nest: z.boolean().optional(),
	rules: z.array(FormatRule).max(20).optional()
});
export type ListView = z.infer<typeof ListView>;

export const SprintMeta = z.object({
	state: SprintState,
	goal: z.string().nullable(),
	completedAt: z.string().nullable(),
	order: z.number().optional(),
	hidden: z.boolean().optional(),
	auto: z.boolean().optional(),
	startAt: z.string().nullable().optional(),
	endAt: z.string().nullable().optional(),
	committed: z.object({ points: z.number(), count: z.number().int() }).nullable().optional()
});
export type SprintMeta = z.infer<typeof SprintMeta>;

/** Work type icons: our own small set (drawn in app/src/lib/ui/TypeIcon.svelte). */
export const TYPE_ICON_IDS = ['epic', 'story', 'task', 'bug', 'subtask', 'bolt', 'star', 'flag', 'shield', 'wrench', 'book', 'beaker', 'chat', 'target', 'heart', 'gem'] as const;
export type TypeIconId = (typeof TYPE_ICON_IDS)[number];

/** Custom field kinds stored in GitHub TEXT fields (formula: a NUMBER field the app computes and never writes). */
export const CUSTOM_KINDS = ['paragraph', 'checkbox', 'url', 'people', 'labels', 'formula', 'cascade', 'timestamp'] as const;
export const CustomKind = z.enum(CUSTOM_KINDS);
export type CustomKind = z.infer<typeof CustomKind>;
/** The config entry for one custom field: kind, formula text, dependent dropdown tree, label choices. Short keys keep the README small. */
export const CustomKindHint = z.object({
	k: CustomKind,
	f: z.string().max(300).optional(),
	o: z.record(z.string().max(60), z.array(z.string().max(60)).max(30)).optional(),
	l: z.array(z.string().max(50)).max(50).optional()
});
export type CustomKindHint = z.infer<typeof CustomKindHint>;

export const SpaceConfig = z.object({
	v: z.literal(1),
	rev: z.number().int().nonnegative(),
	key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/),
	name: z.string(),
	defaultRepo: z.string(),
	fields: z.object({
		status: z.string(),
		priority: z.string(),
		sprint: z.string(),
		points: z.string(),
		due: z.string()
	}),
	statusMeta: z.record(z.string(), z.object({ category: StatusCategory })),
	workflow: z.object({
		mode: z.enum(['free', 'restricted']),
		transitions: z.array(WorkflowTransition),
		global: z.array(z.string()),
		/** Optional per-work-type workflows (key: work type name). A type without an entry uses the space workflow. */
		byType: z
			.record(z.string(), z.object({ mode: z.enum(['free', 'restricted']), transitions: z.array(WorkflowTransition), global: z.array(z.string()) }))
			.optional(),
		/** Transition rules (optional): who may move, fields the transition screen asks for, assign on move (workflow.ts). */
		rules: z.array(TransitionRuleSchema).max(100).optional(),
		/** Workflow diagram node positions by status id ('*' for the "Any status" node); absent nodes are placed automatically. */
		positions: z.record(z.string().max(100), z.object({ x: z.number().int().min(0).max(10000), y: z.number().int().min(0).max(10000) })).optional()
	}),
	workTypes: z.object({
		mode: z.enum(['native', 'label']),
		levels: z.record(z.string(), z.number().int())
	}),
	boards: z.array(Board),
	sprints: z.record(z.string(), SprintMeta),
	components: z.record(
		z.string(),
		z.object({ lead: z.string().nullable().optional(), defaultAssignee: z.string().nullable().optional(), description: z.string().nullable().optional() })
	),
	sharedFilters: z.array(z.object({ id: z.string(), name: z.string(), query: z.string(), owner: z.string().optional() })),
	automation: z.object({
		prOpened: z.string().nullable(),
		prMerged: z.string().nullable(),
		/**
		 * Who agreed that webhook automation (PR rules from webhooks, smart commits) acts with their GitHub account.
		 * Display copy only: the Worker trusts its own D1 consent row, and skips when the two disagree.
		 * Set and cleared only through `PUT/DELETE /spaces/:sid/automation/actor`, never through a config patch.
		 */
		actor: z.object({ login: z.string(), consentedAt: z.string() }).nullable().optional()
	}),
	/** Priority option id that new items without a priority get (Priorities screen, "Set default"). Optional: older configs have none. */
	defaultPriority: z.string().nullable().optional(),
	/** Space details screen (optional, older configs have none). */
	description: z.string().max(500).optional(),
	color: z.string().max(20).optional(),
	/** Agile feature toggles; a missing key means on (except `standups`, off unless true). Off hides the matching tab. */
	features: z.object({ backlog: z.boolean(), sprints: z.boolean(), estimation: z.boolean(), releases: z.boolean(), components: z.boolean(), standups: z.boolean() }).partial().optional(),
	/**
	 * Space tabs by id (backlog, board, list, releases, components, and the optional archived and attachments):
	 * order, hidden tabs, optional tabs added to the space, the tab the space opens on, and renamed tab labels.
	 */
	tabs: z
		.object({
			order: z.array(z.string()),
			hidden: z.array(z.string()),
			added: z.array(z.string().max(20)).max(10).optional(),
			default: z.string().max(20).optional(),
			labels: z.record(z.string().max(20), z.string().trim().min(1).max(30)).optional()
		})
		.optional(),
	/** Smart commits from push webhooks (`KEY-12 #comment text`, `#done`). */
	smartCommits: z.boolean().optional(),
	/** Working weekdays and holidays; absent means every day counts. */
	workingDays: WorkingDays.optional(),
	/** Dashboards shared with everyone in the space (Reports tab). */
	dashboards: z.array(Dashboard).max(20).optional(),
	/** Item view Details layout per work type name: field order and hidden fields (Fields settings, "Field layout"). */
	fieldLayouts: z
		.record(
			z.string().max(60),
			z.object({
				order: z.array(z.string().max(30)).max(40),
				hidden: z.array(z.string().max(30)).max(40),
				/** Fields a new item of this type must have (checked on create and on moves to a done status; shared/fieldRules.ts). */
				required: z.array(z.string().max(30)).max(20).optional(),
				/** Fields the Details panel leaves out while they have no value. */
				hideEmpty: z.array(z.string().max(30)).max(40).optional(),
				/** Fields shown in the main column (under the description) instead of the Details panel. */
				main: z.array(z.string().max(30)).max(40).optional()
			})
		)
		.optional(),
	/** Icon per work type name, from our own set (`TYPE_ICON_IDS`); a type without one keeps its built-in icon. */
	typeIcons: z.record(z.string().max(60), z.enum(TYPE_ICON_IDS)).optional(),
	/** Custom field kinds beyond GitHub's own types, by Project field id (shared/fieldKinds.ts). */
	fieldKinds: z.record(z.string().max(100), CustomKindHint).optional(),
	/** The space's shared list view (List tab: columns, widths, sort, grouping, format rules). */
	listView: ListView.optional(),
	/** Card covers people picked, by issue node id (shared/cover.ts). Written only by PUT /items/:iid/cover. */
	covers: z
		.record(z.string().max(100), z.string().regex(COVER_VALUE_RE))
		.refine((m) => Object.keys(m).length <= MAX_COVERS, `At most ${MAX_COVERS} card covers`)
		.optional()
});
export type SpaceConfig = z.infer<typeof SpaceConfig>;

/* ---------- spaces ---------- */

export const Space = z.object({
	id: z.string(), // our D1 id
	projectId: z.string(), // ProjectV2 node id
	ownerLogin: z.string(),
	ownerType: z.enum(['User', 'Organization']),
	projectNumber: z.number().int(),
	key: z.string(),
	name: z.string(),
	syncMode: z.enum(['poll', 'webhook']),
	url: z.string().optional()
});
export type Space = z.infer<typeof Space>;

export const ViewerPermission = z.enum(['read', 'write', 'admin']);
export type ViewerPermission = z.infer<typeof ViewerPermission>;

export const SpaceDetail = Space.extend({
	config: SpaceConfig,
	statuses: z.array(StatusOption),
	priorities: z.array(Priority),
	sprints: z.array(Sprint),
	repos: z.array(Repo),
	viewerPermission: ViewerPermission
});
export type SpaceDetail = z.infer<typeof SpaceDetail>;

/* ---------- items ---------- */

export const ItemState = z.enum(['OPEN', 'CLOSED']);
export const StateReason = z.enum(['COMPLETED', 'NOT_PLANNED', 'DUPLICATE', 'REOPENED']).nullable();

export const Item = z.object({
	id: z.string(), // issue node id
	projectItemId: z.string(),
	repo: z.string(), // repo node id
	repoName: z.string(), // owner/name
	number: z.number().int(),
	key: z.string(), // e.g. APP-123 or APP-web-123
	title: z.string(),
	type: z.string().nullable(), // work type name
	statusId: z.string().nullable(),
	priorityId: z.string().nullable(),
	sprintId: z.string().nullable(),
	points: z.number().nullable(),
	dueDate: IsoDate.nullable(),
	assignees: z.array(User),
	labels: z.array(Label),
	milestone: z.string().nullable(), // version title
	parentId: z.string().nullable(),
	subIssues: z.object({ total: z.number().int(), completed: z.number().int() }),
	flagged: z.boolean(),
	state: ItemState,
	stateReason: StateReason,
	position: z.number().int(), // index in the Project's global order
	updatedAt: IsoDateTime,
	// Optional list fields for the Reporter, Created and Watching filters (the mock fills them; ItemDetail has them always).
	author: User.nullable().optional(),
	createdAt: IsoDateTime.optional(),
	/** Resolved date (GitHub `closedAt`), null while open. */
	closedAt: IsoDateTime.nullable().optional(),
	watching: z.boolean().optional(),
	/** GitHub Project custom fields we did not create, by field id: text, number, date (YYYY-MM-DD), option id or iteration id. */
	custom: z.record(z.string(), z.union([z.string(), z.number()])).optional()
});
export type Item = z.infer<typeof Item>;

/** A GitHub Project field the space does not manage itself (shown in the item's "More fields" group). */
export const CustomField = z.object({
	id: z.string(),
	name: z.string(),
	dataType: z.enum(['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT', 'ITERATION']),
	options: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })).optional(),
	iterations: z.array(z.object({ id: z.string(), title: z.string(), startDate: z.string() })).optional(),
	/** The space's kind for this field (config `fieldKinds`); absent for a plain GitHub field. */
	kind: CustomKind.optional(),
	/** Formula text (kind formula), e.g. `{Story points} * 2`. */
	formula: z.string().optional(),
	/** Dependent dropdown: child options per parent option (kind cascade). */
	tree: z.record(z.string(), z.array(z.string())).optional(),
	/** Allowed labels (kind labels); absent means any label. */
	choices: z.array(z.string()).optional()
});
export type CustomField = z.infer<typeof CustomField>;

export const ItemRef = z.object({
	id: z.string(),
	key: z.string(),
	number: z.number().int(),
	repoName: z.string(),
	title: z.string(),
	state: ItemState,
	type: z.string().nullable().optional(),
	statusId: z.string().nullable().optional()
});
export type ItemRef = z.infer<typeof ItemRef>;

export const StatusChange = z.object({
	at: IsoDateTime,
	actor: User.nullable(),
	from: z.string().nullable(),
	to: z.string().nullable()
});

/**
 * One History entry from the issue timeline other than a status change (those stay in `timeline`).
 * `from` and `to` are the old and new values as GitHub records them: a login, a label name, a title,
 * a milestone title, a close reason (COMPLETED, NOT_PLANNED, DUPLICATE) or the parent's key.
 * Project field changes other than status are not in the issue timeline: the app records the ones it makes itself
 * (priority, story points, sprint, due date, start date, estimate and custom fields) in D1 as `field` events, with
 * the field's name in `field` and the old and new values as people read them. Changes made on github.com stay unseen.
 */
export const HistoryKind = z.enum(['assigned', 'unassigned', 'labeled', 'unlabeled', 'renamed', 'milestoned', 'demilestoned', 'closed', 'reopened', 'parentAdded', 'parentRemoved', 'field']);
export type HistoryKind = z.infer<typeof HistoryKind>;
export const ItemHistoryEvent = z.object({
	kind: HistoryKind,
	at: IsoDateTime,
	actor: User.nullable(),
	from: z.string().nullable(),
	to: z.string().nullable(),
	/** `field` events: the Project field's name (Priority, Sprint, a custom field...). */
	field: z.string().max(100).optional()
});
export type ItemHistoryEvent = z.infer<typeof ItemHistoryEvent>;

export const ItemDetail = Item.extend({
	body: z.string(),
	bodyHTML: z.string(),
	author: User.nullable(),
	createdAt: IsoDateTime,
	url: z.string(),
	parent: ItemRef.nullable(),
	children: z.array(ItemRef),
	blockedBy: z.array(ItemRef),
	blocking: z.array(ItemRef),
	relatedRefs: z.array(ItemRef),
	timeline: z.array(StatusChange),
	/** Other History entries (assignee, labels, title, version, close / reopen, parent). Optional: older servers leave it out. */
	events: z.array(ItemHistoryEvent).optional(),
	viewerCanUpdate: z.boolean(),
	watching: z.boolean()
});
export type ItemDetail = z.infer<typeof ItemDetail>;

export const Comment = z.object({
	id: z.string(),
	author: User.nullable(),
	body: z.string(),
	bodyHTML: z.string(),
	createdAt: IsoDateTime,
	updatedAt: IsoDateTime,
	viewerCanUpdate: z.boolean(),
	viewerCanDelete: z.boolean(),
	reactions: z.record(z.string(), z.number().int()).optional(),
	/** Reactions the signed-in user has given (GitHub `viewerHasReacted`), so a second click removes one. */
	myReactions: z.array(z.string()).optional()
});
export type Comment = z.infer<typeof Comment>;

export const NotificationKind = z.enum([
	'assigned',
	'unassigned',
	'status_changed',
	'priority_changed',
	'sprint_changed',
	'commented',
	'mentioned',
	'created',
	'sprint_started',
	'sprint_completed',
	'labeled',
	'renamed'
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const Notification = z.object({
	id: z.string(),
	spaceId: z.string().nullable(),
	issueId: z.string(),
	issueKey: z.string(),
	kind: NotificationKind,
	actorLogin: z.string(),
	summary: z.string(),
	burstCount: z.number().int(),
	readAt: IsoDateTime.nullable(),
	createdAt: IsoDateTime,
	spaceKey: z.string().nullable().optional(), // for links: /s/<spaceKey>/item/<number>
	number: z.number().int().nullable().optional(), // issue number; absent for sprint events
	route: z.string().nullable().optional() // item route segment (`7` or `api-7` in multi-repo spaces): /s/<spaceKey>/item/<route> (REV-17)
});
export type Notification = z.infer<typeof Notification>;

export const NotificationPrefs = z.object({
	pushEnabled: z.boolean(),
	events: z.array(NotificationKind),
	mutedSpaces: z.array(z.string()),
	onlyMyItems: z.boolean(),
	/** Changes made directly on github.com (seen by the changes poll or a webhook). Absent means on. */
	githubChanges: z.boolean().optional()
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

export const SavedFilter = z.object({
	id: z.string(),
	name: z.string().min(1).max(120),
	query: z.string().max(4000),
	spaceId: z.string().nullable(),
	starred: z.boolean(),
	/** What the filter is for (filters page, save dialog). */
	description: z.string().max(500).nullable().optional(),
	/** Login of the person who saved it (set by the server). */
	owner: z.string().optional(),
	/** The caller's rights: the owner, an editor (name, description, query) or a viewer (runs it). Set by the server. */
	access: z.enum(['owner', 'edit', 'view']).optional(),
	/** People who may run it, and people who may also change it (logins). Listed for the owner only. */
	viewers: z.array(z.string()).optional(),
	editors: z.array(z.string()).optional()
});
export type SavedFilter = z.infer<typeof SavedFilter>;

/** Live hint sent through SpaceRoom. Browsers refetch with their own access. */
export const LiveHint = z.discriminatedUnion('t', [
	z.object({ t: z.literal('items'), ids: z.array(z.string()), by: z.string(), at: z.string() }),
	z.object({ t: z.literal('config'), rev: z.number().int(), by: z.string(), at: z.string() }),
	z.object({ t: z.literal('sprints'), id: z.string().optional(), by: z.string(), at: z.string() }),
	/** A comment on `itemId` was added, edited or deleted: refetch only that item's comments. */
	z.object({ t: z.literal('comments'), itemId: z.string(), by: z.string(), at: z.string() })
]);
export type LiveHint = z.infer<typeof LiveHint>;

export const ApiError = z.object({
	error: z.object({
		code: z.string(), // e.g. not_found, unauthorized, forbidden, rate_limited, conflict, invalid, not_implemented, github_error
		message: z.string(),
		retryAfter: z.number().optional(),
		details: z.unknown().optional()
	})
});
export type ApiError = z.infer<typeof ApiError>;
