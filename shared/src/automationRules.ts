import { z } from 'zod';
import { IsoDate, type Item, type SpaceDetail } from './domain';
import { compileQuery, type QueryContext } from './query';

/**
 * Automation rules (PLATFORM round 4): "when <event> if <query> then <actions>".
 *
 * App events (created, status changed, assigned, field changed, comment added) run in the acting person's own
 * session, right after their change. GitHub events (PR opened or merged) run only as the space admin who turned
 * on "Run automation from GitHub events as me". Loop protection: changes made by a rule do not start other
 * rules unless that rule allows it, a rule never runs twice in one chain, and chains stop at MAX_DEPTH.
 */

export const RULE_EVENTS = {
	created: 'Work item created',
	status_changed: 'Status changed',
	assigned: 'Work item assigned',
	field_changed: 'Field changed',
	commented: 'Comment added',
	pr_opened: 'Pull request opened',
	pr_merged: 'Pull request merged'
} as const;
export type AutomationEventKind = keyof typeof RULE_EVENTS;
export const AutomationEventKind = z.enum(Object.keys(RULE_EVENTS) as [AutomationEventKind, ...AutomationEventKind[]]);

export const RULE_FIELDS = { priority: 'Priority', sprint: 'Sprint', points: 'Story points', due: 'Due date' } as const;
export type RuleField = keyof typeof RULE_FIELDS;
const RuleFieldSchema = z.enum(['priority', 'sprint', 'points', 'due']);

export const RuleTrigger = z.object({
	event: AutomationEventKind,
	/** status_changed: only moves into this status id (null: any status). */
	toStatus: z.string().nullable().optional(),
	/** field_changed: which field. */
	field: RuleFieldSchema.optional()
});
export type RuleTrigger = z.infer<typeof RuleTrigger>;

/** `assign` targets: a login, or one of these. */
export const ASSIGN_SPECIAL = { '@reporter': 'The reporter', '@actor': 'The person who made the change', '@none': 'Nobody (unassign everyone)' } as const;

export const RuleAction = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('set_field'),
		field: RuleFieldSchema,
		/** Option or iteration id (priority, sprint), a number (points), a date (due), or null to clear. */
		value: z.union([z.string().max(100), z.number(), z.null()])
	}),
	z.object({ kind: z.literal('assign'), to: z.string().trim().min(1).max(40) }),
	z.object({ kind: z.literal('add_label'), label: z.string().trim().min(1).max(50) }),
	z.object({ kind: z.literal('comment'), body: z.string().trim().min(1).max(2000) }),
	z.object({ kind: z.literal('transition'), statusId: z.string().min(1) })
]);
export type RuleAction = z.infer<typeof RuleAction>;

export const AutomationRule = z.object({
	id: z.string().min(1).max(40),
	name: z.string().trim().min(1).max(80),
	enabled: z.boolean(),
	trigger: RuleTrigger,
	/** Query the item must match ('' = every item). */
	condition: z.string().max(500),
	actions: z.array(RuleAction).min(1).max(5),
	/** Let this rule's changes start other rules (off by default). */
	triggersOthers: z.boolean().default(false)
});
export type AutomationRule = z.infer<typeof AutomationRule>;

export const MAX_RULES = 20;
/** Longest chain of rules one change can start (the first rule counts as 1). */
export const MAX_DEPTH = 3;
/** Most actions one change may cause across its whole chain (keeps a run inside the subrequest budget). */
export const MAX_ACTIONS_PER_RUN = 8;

/** An app or GitHub event as rules see it. `chain`: ids of the rules whose actions caused it (empty for people). */
export interface RuleEvent {
	kind: AutomationEventKind;
	itemId: string;
	actor: string;
	/** status_changed: the new status id. */
	statusId?: string | null;
	/** field_changed: the field. */
	field?: RuleField;
	chain: string[];
}

/** Whether a rule should run for an event, and why not. */
export function ruleApplies(rule: AutomationRule, ev: RuleEvent, rulesById: Map<string, AutomationRule>): { run: true } | { run: false; reason: string } {
	if (!rule.enabled) return { run: false, reason: 'rule is off' };
	if (rule.trigger.event !== ev.kind) return { run: false, reason: 'different event' };
	if (ev.kind === 'status_changed' && rule.trigger.toStatus && rule.trigger.toStatus !== ev.statusId) return { run: false, reason: 'different status' };
	if (ev.kind === 'field_changed' && rule.trigger.field && rule.trigger.field !== ev.field) return { run: false, reason: 'different field' };
	if (ev.chain.length) {
		if (ev.chain.includes(rule.id)) return { run: false, reason: 'loop: this rule already ran in this chain' };
		if (ev.chain.length >= MAX_DEPTH) return { run: false, reason: `chain longer than ${MAX_DEPTH} rules` };
		const last = rulesById.get(ev.chain.at(-1)!);
		if (!last?.triggersOthers) return { run: false, reason: 'started by another rule that does not trigger others' };
	}
	return { run: true };
}

/** The item matches the rule's condition. A broken condition never matches (and says why). */
export function conditionMatches(rule: AutomationRule, item: Item, ctx: QueryContext): { ok: boolean; error?: string } {
	if (!rule.condition.trim()) return { ok: true };
	const c = compileQuery(rule.condition, ctx);
	if (!c.ok) return { ok: false, error: c.error.message };
	return { ok: c.filter(item) };
}

/** One concrete change to make, with a sentence for the log and the dry run. */
export type PlannedAction =
	| { kind: 'field'; field: RuleField; value: string | number | null; text: string }
	| { kind: 'assign'; logins: string[]; text: string }
	| { kind: 'label'; label: string; text: string }
	| { kind: 'comment'; body: string; text: string }
	| { kind: 'transition'; statusId: string; text: string };

type Names = Pick<SpaceDetail, 'statuses' | 'priorities' | 'sprints'>;

/** The changes a rule makes to an item; actions that would change nothing are left out. */
export function planActions(rule: AutomationRule, item: Item & { author?: { login: string } | null }, ev: Pick<RuleEvent, 'actor'>, names: Names): PlannedAction[] {
	const out: PlannedAction[] = [];
	const statusName = (id: string) => names.statuses.find((s) => s.id === id)?.name ?? id;
	const current: Record<RuleField, unknown> = { priority: item.priorityId, sprint: item.sprintId, points: item.points, due: item.dueDate };
	for (const a of rule.actions) {
		if (a.kind === 'set_field') {
			if ((current[a.field] ?? null) === a.value) continue;
			const shown =
				a.value === null
					? 'nothing'
					: a.field === 'priority'
						? (names.priorities.find((p) => p.id === a.value)?.name ?? String(a.value))
						: a.field === 'sprint'
							? (names.sprints.find((s) => s.id === a.value)?.title ?? String(a.value))
							: String(a.value);
			out.push({ kind: 'field', field: a.field, value: a.value, text: `set ${RULE_FIELDS[a.field]} to ${shown}` });
		} else if (a.kind === 'assign') {
			const to = a.to === '@reporter' ? (item.author?.login ?? null) : a.to === '@actor' ? ev.actor : a.to === '@none' ? null : a.to.replace(/^@/, '');
			const have = item.assignees.map((x) => x.login.toLowerCase());
			if (a.to === '@none') {
				if (have.length) out.push({ kind: 'assign', logins: [], text: 'unassign everyone' });
			} else if (to && !(have.length === 1 && have[0] === to.toLowerCase())) out.push({ kind: 'assign', logins: [to], text: `assign ${to}` });
		} else if (a.kind === 'add_label') {
			if (item.labels.some((l) => l.name.toLowerCase() === a.label.toLowerCase())) continue;
			out.push({ kind: 'label', label: a.label, text: `add the label ${a.label}` });
		} else if (a.kind === 'comment') {
			out.push({ kind: 'comment', body: a.body, text: 'add a comment' });
		} else if (a.kind === 'transition') {
			if (item.statusId === a.statusId) continue;
			out.push({ kind: 'transition', statusId: a.statusId, text: `move to ${statusName(a.statusId)}` });
		}
	}
	return out;
}

/** The events a planned action causes (for chaining), keyed to the rule that made them. */
export function followUps(p: PlannedAction, ev: RuleEvent, ruleId: string, actor: string): RuleEvent | null {
	const base = { itemId: ev.itemId, actor, chain: [...ev.chain, ruleId] };
	if (p.kind === 'transition') return { ...base, kind: 'status_changed', statusId: p.statusId };
	if (p.kind === 'assign' && p.logins.length) return { ...base, kind: 'assigned' };
	if (p.kind === 'field') return { ...base, kind: 'field_changed', field: p.field };
	if (p.kind === 'comment') return { ...base, kind: 'commented' };
	return null;
}

/** Problems with a rule against the space (unknown statuses, options, a bad query), as sentences. */
export function ruleProblems(rule: AutomationRule, space: Names & Partial<Pick<SpaceDetail, 'config'>>): string[] {
	const out: string[] = [];
	const has = (list: { id: string }[], id: string) => list.some((x) => x.id === id);
	if (rule.trigger.event === 'status_changed' && rule.trigger.toStatus && !has(space.statuses, rule.trigger.toStatus)) out.push('The trigger names a status this space does not have.');
	if (rule.trigger.event === 'field_changed' && !rule.trigger.field) out.push('Pick the field the trigger watches.');
	if (rule.condition.trim()) {
		const c = compileQuery(rule.condition, { space: space as SpaceDetail });
		if (!c.ok) out.push(`Condition: ${c.error.message}`);
	}
	for (const a of rule.actions) {
		if (a.kind === 'transition' && !has(space.statuses, a.statusId)) out.push('A transition names a status this space does not have.');
		if (a.kind === 'set_field' && a.value !== null) {
			if (a.field === 'priority' && !has(space.priorities, String(a.value))) out.push('Set priority names an unknown priority.');
			if (a.field === 'sprint' && !space.sprints.some((s) => s.id === a.value)) out.push('Set sprint names an unknown sprint.');
			if (a.field === 'points' && typeof a.value !== 'number') out.push('Story points must be a number.');
			if (a.field === 'due' && !IsoDate.safeParse(a.value).success) out.push('Due date must be a date like 2026-12-31.');
		}
		if (a.kind === 'assign' && !(a.to in ASSIGN_SPECIAL) && !/^@?[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(a.to)) out.push(`"${a.to}" is not a GitHub login.`);
	}
	return out;
}

export const AutomationRulesState = z.object({ rules: z.array(AutomationRule), updatedBy: z.string().nullable(), updatedAt: z.string().nullable() });
export type AutomationRulesState = z.infer<typeof AutomationRulesState>;

export const DryRunResult = z.object({
	checked: z.number().int(),
	matches: z.array(z.object({ key: z.string(), title: z.string(), actions: z.array(z.string()) })),
	problems: z.array(z.string())
});
export type DryRunResult = z.infer<typeof DryRunResult>;

/** Dry run: which of `items` the rule would change right now (the trigger taken as given), and how. */
export function dryRun(rule: AutomationRule, items: (Item & { author?: { login: string } | null })[], space: Names & Partial<Pick<SpaceDetail, 'config'>>, ctx: QueryContext, actor: string): DryRunResult {
	const problems = ruleProblems(rule, space);
	if (problems.length) return { checked: 0, matches: [], problems };
	const matches: DryRunResult['matches'] = [];
	for (const it of items) {
		if (!conditionMatches(rule, it, ctx).ok) continue;
		const plan = planActions(rule, it, { actor }, space);
		if (plan.length) matches.push({ key: it.key, title: it.title, actions: plan.map((p) => p.text) });
	}
	return { checked: items.length, matches: matches.slice(0, 50), problems };
}

const none = z.object({}).strict();
const r = <P extends z.ZodTypeAny, Q extends z.ZodTypeAny, B extends z.ZodTypeAny, R extends z.ZodTypeAny>(d: { params?: P; query?: Q; body?: B; response: R }) =>
	({ params: (d.params ?? none) as P, query: (d.query ?? none) as Q, body: (d.body ?? none) as B, response: d.response }) as { params: P; query: Q; body: B; response: R };
const Sid = z.object({ sid: z.string() });

export const automationRuleRouteShapes = {
	'GET /spaces/:sid/automation-rules': r({ params: Sid, response: AutomationRulesState }),
	'PUT /spaces/:sid/automation-rules': r({ params: Sid, body: z.object({ rules: z.array(AutomationRule).max(MAX_RULES) }), response: AutomationRulesState }),
	'POST /spaces/:sid/automation-rules/dry-run': r({ params: Sid, body: z.object({ rule: AutomationRule }), response: DryRunResult })
};
