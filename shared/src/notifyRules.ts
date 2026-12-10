import { z } from 'zod';

/**
 * Per-space notification rules (space settings, PLATFORM round 4). For each event a space admin picks extra
 * recipients; everyone still filters with their own notification preferences. Stored in D1 (not the README),
 * changed by space admins only.
 */

export const RuleEvent = z.enum(['created', 'assigned', 'status_changed', 'commented', 'mentioned', 'sprint_started', 'sprint_completed']);
export type RuleEvent = z.infer<typeof RuleEvent>;

export const RULE_EVENTS: { kind: RuleEvent; label: string }[] = [
	{ kind: 'created', label: 'Work item created' },
	{ kind: 'assigned', label: 'Work item assigned' },
	{ kind: 'status_changed', label: 'Status changed' },
	{ kind: 'commented', label: 'Comment added' },
	{ kind: 'mentioned', label: 'Someone mentioned' },
	{ kind: 'sprint_started', label: 'Sprint started' },
	{ kind: 'sprint_completed', label: 'Sprint completed' }
];

const Login = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/);

export const RuleRecipients = z.object({
	assignee: z.boolean(),
	reporter: z.boolean(),
	watchers: z.boolean(),
	admins: z.boolean(),
	users: z.array(Login).max(20)
});
export type RuleRecipients = z.infer<typeof RuleRecipients>;

export const NO_RECIPIENTS: RuleRecipients = { assignee: false, reporter: false, watchers: false, admins: false, users: [] };

export const SpaceNotificationRules = z.object({
	rules: z.partialRecord(RuleEvent, RuleRecipients),
	/** Space admins when the rules were last saved (GitHub repo admins of the space's default repo). */
	admins: z.array(z.string()),
	/** "Notify about changes made on github.com" (on by default). */
	githubChanges: z.boolean(),
	updatedBy: z.string().nullable(),
	updatedAt: z.string().nullable()
});
export type SpaceNotificationRules = z.infer<typeof SpaceNotificationRules>;

/** Extra recipients (lowercase logins) for one event under a rule. The caller removes the actor and applies prefs. */
export function ruleRecipients(
	rule: RuleRecipients | undefined,
	facts: { assignees?: string[]; author?: string | null; watchers?: string[]; admins?: string[] }
): string[] {
	if (!rule) return [];
	const out = new Set<string>();
	const add = (xs: (string | null | undefined)[] | undefined) => {
		for (const x of xs ?? []) if (x) out.add(x.toLowerCase());
	};
	if (rule.assignee) add(facts.assignees);
	if (rule.reporter) add([facts.author]);
	if (rule.watchers) add(facts.watchers);
	if (rule.admins) add(facts.admins);
	add(rule.users);
	return [...out];
}

/** Does any rule need the watcher list (so notify loads it even for targeted events)? */
export function ruleWantsWatchers(rule: RuleRecipients | undefined): boolean {
	return !!rule?.watchers;
}

const none = z.object({}).strict();
const Sid = z.object({ sid: z.string() });

export const notifyRuleRouteShapes = {
	'GET /spaces/:sid/notification-rules': { params: Sid, query: none, body: none, response: SpaceNotificationRules },
	'PUT /spaces/:sid/notification-rules': {
		params: Sid,
		query: none,
		/** `rules` or `githubChanges` left out keeps the saved value. */
		body: z.object({ rules: z.partialRecord(RuleEvent, RuleRecipients).optional(), githubChanges: z.boolean().optional() }),
		response: SpaceNotificationRules
	}
} as const;
