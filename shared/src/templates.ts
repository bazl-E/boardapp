import { z } from 'zod';
import { Board, SpaceConfig as SpaceConfigSchema, StatusCategory, TransitionRuleSchema, type SpaceConfig, type SpaceDetail, type CustomField } from './domain';

/**
 * Space templates (PLATFORM round 4). A template is a space's setup without its data: statuses, workflow,
 * boards, custom fields, priorities and work type levels. It refers to statuses by NAME, because option ids
 * belong to one GitHub Project. Automation is always off in a template. Saved templates are per person (D1);
 * three built-in ones are offered too.
 */

const OptionColor = z.enum(['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']);
const Name = z.string().trim().min(1).max(100);
const Transition = z.object({ from: z.string(), to: Name, name: z.string().max(100).optional() }); // from: a status name or '*'
/** A workflow transition rule with status NAMES in from (or '*') and to, like the transitions. */
const TemplateRule = TransitionRuleSchema.extend({ to: Name });
const FieldLayouts = SpaceConfigSchema.shape.fieldLayouts;

export const TemplateBody = z.object({
	boardType: z.enum(['scrum', 'kanban']),
	statuses: z.array(z.object({ name: Name, color: OptionColor, category: StatusCategory })).min(1).max(30),
	priorities: z.array(z.object({ name: Name, color: OptionColor })).min(1).max(20),
	defaultPriority: z.string().nullable().optional(),
	workflow: z.object({
		mode: z.enum(['free', 'restricted']),
		transitions: z.array(Transition).max(300),
		global: z.array(Name).max(30),
		/** Workflow transition rules (who may move, required fields, assign on move); optional for older templates. */
		rules: z.array(TemplateRule).max(100).optional()
	}),
	/** Item view field layout per work type (order and hidden fields); optional for older templates. */
	fieldLayouts: FieldLayouts,
	board: Board.omit({ id: true, columns: true, filter: true }).extend({
		columns: z.array(z.object({ name: Name, statuses: z.array(Name), min: z.number().int().nullable(), max: z.number().int().nullable() })).max(30)
	}),
	workTypes: z.object({ mode: z.enum(['native', 'label']), levels: z.record(z.string(), z.number().int()) }),
	features: z.object({ backlog: z.boolean(), sprints: z.boolean(), estimation: z.boolean(), releases: z.boolean(), components: z.boolean() }).partial().optional(),
	fields: z.array(z.object({ name: Name, dataType: z.enum(['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT']), options: z.array(Name).max(50).optional() })).max(8)
});
export type TemplateBody = z.infer<typeof TemplateBody>;

export const SpaceTemplate = z.object({
	id: z.string(),
	name: z.string(),
	description: z.string().nullable(),
	builtIn: z.boolean(),
	body: TemplateBody
});
export type SpaceTemplate = z.infer<typeof SpaceTemplate>;

export const MAX_TEMPLATES = 20;

const board = (type: 'scrum' | 'kanban', columns: TemplateBody['board']['columns'], over: Partial<TemplateBody['board']> = {}): TemplateBody['board'] => ({
	name: 'Board',
	type,
	columns,
	swimlanes: { by: 'none' },
	customFilters: [],
	card: { fields: [], colorBy: 'none' },
	estimation: type === 'scrum' ? 'points' : 'none',
	kanbanBacklog: false,
	...over
});
const col = (name: string, statuses = [name]) => ({ name, statuses, min: null, max: null });
const PRIORITIES: TemplateBody['priorities'] = [
	{ name: 'Highest', color: 'RED' },
	{ name: 'High', color: 'ORANGE' },
	{ name: 'Medium', color: 'YELLOW' },
	{ name: 'Low', color: 'BLUE' },
	{ name: 'Lowest', color: 'GRAY' }
];
const LEVELS = { Epic: 1, Story: 0, Task: 0, Bug: 0, Subtask: -1 };
const FIVE: TemplateBody['statuses'] = [
	{ name: 'To Do', color: 'GRAY', category: 'todo' },
	{ name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ name: 'In Review', color: 'PURPLE', category: 'inprogress' },
	{ name: 'Ready for Testing', color: 'YELLOW', category: 'inprogress' },
	{ name: 'Done', color: 'GREEN', category: 'done' }
];

export const BUILT_IN_TEMPLATES: SpaceTemplate[] = [
	{
		id: 'builtin:scrum',
		name: 'Scrum',
		description: 'Plan sprints from a backlog, then track them on the board.',
		builtIn: true,
		body: {
			boardType: 'scrum',
			statuses: FIVE,
			priorities: PRIORITIES,
			workflow: { mode: 'free', transitions: [], global: [] },
			board: board('scrum', FIVE.map((s) => col(s.name))),
			workTypes: { mode: 'native', levels: LEVELS },
			fields: []
		}
	},
	{
		id: 'builtin:kanban',
		name: 'Kanban',
		description: 'A continuous flow of work on one board, with WIP limits.',
		builtIn: true,
		body: {
			boardType: 'kanban',
			statuses: FIVE,
			priorities: PRIORITIES,
			workflow: { mode: 'free', transitions: [], global: [] },
			board: board('kanban', [col('To Do'), { ...col('In Progress'), max: 5 }, col('In Review'), col('Ready for Testing'), col('Done')]),
			workTypes: { mode: 'native', levels: LEVELS },
			features: { sprints: false },
			fields: []
		}
	},
	{
		id: 'builtin:bugs',
		name: 'Bug tracking',
		description: 'Triage incoming bugs, fix them and confirm the fix, with severity and environment fields.',
		builtIn: true,
		body: {
			boardType: 'kanban',
			statuses: [
				{ name: 'New', color: 'GRAY', category: 'todo' },
				{ name: 'Triaged', color: 'BLUE', category: 'todo' },
				{ name: 'Fixing', color: 'YELLOW', category: 'inprogress' },
				{ name: 'Verifying', color: 'PURPLE', category: 'inprogress' },
				{ name: 'Fixed', color: 'GREEN', category: 'done' },
				{ name: "Won't fix", color: 'RED', category: 'done' }
			],
			priorities: PRIORITIES,
			workflow: {
				mode: 'restricted',
				transitions: [
					{ from: 'New', to: 'Triaged' },
					{ from: 'Triaged', to: 'Fixing' },
					{ from: 'Fixing', to: 'Verifying' },
					{ from: 'Verifying', to: 'Fixed' },
					{ from: 'Verifying', to: 'Fixing', name: 'Reopen' }
				],
				global: ["Won't fix"]
			},
			board: board('kanban', [col('New'), col('Triaged'), { ...col('Fixing'), max: 4 }, col('Verifying'), col('Closed', ['Fixed', "Won't fix"])], { swimlanes: { by: 'priority' } }),
			workTypes: { mode: 'native', levels: LEVELS },
			features: { sprints: false, estimation: false },
			fields: [
				{ name: 'Severity', dataType: 'SINGLE_SELECT', options: ['Critical', 'Major', 'Minor', 'Cosmetic'] },
				{ name: 'Environment', dataType: 'TEXT' }
			]
		}
	}
];

/** A space's setup as a template body (ids turned into names; automation left out). */
export function templateFromSpace(s: Pick<SpaceDetail, 'config' | 'statuses' | 'priorities'>, customFields: CustomField[] = []): TemplateBody {
	const nameOf = new Map(s.statuses.map((o) => [o.id, o.name]));
	const names = (ids: string[]) => ids.map((id) => nameOf.get(id)).filter((x): x is string => !!x);
	const b = s.config.boards[0]!;
	const { id: _id, filter: _f, columns, ...rest } = b;
	return {
		boardType: b.type,
		statuses: s.statuses.map((o) => ({ name: o.name, color: OptionColor.safeParse(o.color).success ? (o.color as z.infer<typeof OptionColor>) : 'GRAY', category: o.category })),
		priorities: s.priorities.length ? s.priorities.map((p) => ({ name: p.name, color: OptionColor.safeParse(p.color).success ? (p.color as z.infer<typeof OptionColor>) : 'GRAY' })) : PRIORITIES,
		defaultPriority: s.priorities.find((p) => p.id === s.config.defaultPriority)?.name ?? null,
		workflow: {
			mode: s.config.workflow.mode,
			transitions: s.config.workflow.transitions
				.map((t) => ({ from: t.from === '*' ? '*' : (nameOf.get(t.from) ?? ''), to: nameOf.get(t.to) ?? '', ...(t.name ? { name: t.name } : {}) }))
				.filter((t) => t.from && t.to),
			global: names(s.config.workflow.global),
			...(s.config.workflow.rules?.length
				? {
						rules: s.config.workflow.rules
							.map((r) => ({ ...r, from: r.from === '*' ? '*' : (nameOf.get(r.from) ?? ''), to: nameOf.get(r.to) ?? '' }))
							.filter((r) => r.from && r.to)
					}
				: {})
		},
		...(s.config.fieldLayouts && Object.keys(s.config.fieldLayouts).length ? { fieldLayouts: structuredClone(s.config.fieldLayouts) } : {}),
		board: { ...rest, name: rest.name, columns: columns.map((c) => ({ name: c.name, statuses: names(c.statuses), min: c.min, max: c.max })) },
		workTypes: { mode: s.config.workTypes.mode, levels: { ...s.config.workTypes.levels } },
		...(s.config.features ? { features: { ...s.config.features } } : {}),
		fields: customFields
			.filter((f) => f.dataType !== 'ITERATION')
			.slice(0, 8)
			.map((f) => ({ name: f.name, dataType: f.dataType as 'TEXT' | 'NUMBER' | 'DATE' | 'SINGLE_SELECT', ...(f.options ? { options: f.options.map((o) => o.name).slice(0, 50) } : {}) }))
	};
}

/**
 * Fill a fresh space config from a template once the Project's Status and Priority options exist.
 * `statusIds` and `priorityIds` map names (case-insensitive) to the new option ids.
 */
export function applyTemplate(cfg: SpaceConfig, t: TemplateBody, statusIds: Map<string, string>, priorityIds: Map<string, string>): SpaceConfig {
	const id = (n: string) => statusIds.get(n.toLowerCase());
	const ids = (ns: string[]) => ns.map(id).filter((x): x is string => !!x);
	const out: SpaceConfig = structuredClone(cfg);
	out.statusMeta = {};
	for (const s of t.statuses) {
		const sid = id(s.name);
		if (sid) out.statusMeta[sid] = { category: s.category };
	}
	out.workflow = {
		mode: t.workflow.mode,
		transitions: t.workflow.transitions
			.map((x) => ({ from: x.from === '*' ? '*' : (id(x.from) ?? ''), to: id(x.to) ?? '', ...(x.name ? { name: x.name } : {}) }))
			.filter((x) => x.from && x.to),
		global: ids(t.workflow.global),
		...(t.workflow.rules?.length
			? {
					rules: t.workflow.rules
						.map((x) => ({ ...x, from: x.from === '*' ? '*' : (id(x.from) ?? ''), to: id(x.to) ?? '' }))
						.filter((x) => x.from && x.to)
				}
			: {})
	};
	if (t.fieldLayouts) out.fieldLayouts = structuredClone(t.fieldLayouts);
	const b0 = out.boards[0]!;
	out.boards = [{ ...t.board, id: b0.id, name: b0.name, filter: '', columns: t.board.columns.map((c) => ({ ...c, statuses: ids(c.statuses) })) }];
	out.workTypes = { mode: t.workTypes.mode, levels: { ...t.workTypes.levels } };
	if (t.features) out.features = { ...t.features };
	out.defaultPriority = t.defaultPriority ? (priorityIds.get(t.defaultPriority.toLowerCase()) ?? null) : null;
	out.automation = { prOpened: null, prMerged: null };
	out.smartCommits = false;
	return out;
}

const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };

export const templateRouteShapes = {
	'GET /me/space-templates': r({ response: z.object({ templates: z.array(SpaceTemplate) }) }),
	'POST /me/space-templates': r({
		body: z.object({ sid: z.string(), name: z.string().trim().min(1).max(80), description: z.string().max(300).nullable().optional() }),
		response: SpaceTemplate
	}),
	'DELETE /me/space-templates/:id': r({ params: z.object({ id: z.string() }), response: z.null() })
};
