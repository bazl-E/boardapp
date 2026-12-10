/**
 * Automation rules (PLATFORM round 4): "when <event> if <query> then <actions>", configured per space on the
 * Automation screen and stored in D1 (`automation_rules`). The pure parts (matching, planning, loop
 * protection) are in shared/src/automationRules.ts.
 *
 * Who acts:
 * - App events (created, status changed, assigned, field changed, comment added) run in the session of the
 *   person who made the change, after the response (waitUntil), and only where that person can write.
 * - GitHub events (PR opened or merged) run only through the existing consent: the space admin who turned on
 *   "Run automation from GitHub events as me", with their own live session (automation.ts).
 * Every run, skip and loop stop is written to the automation log shown on the Automation screen.
 */
import {
	AutomationRule,
	conditionMatches,
	followUps,
	MAX_ACTIONS_PER_RUN,
	planActions,
	ruleApplies,
	type AutomationEventKind,
	type PlannedAction,
	type RuleEvent
} from '@boardapp/shared/automationRules';
import type { FieldWrite } from '@boardapp/shared/api';
import type { Item, SpaceDetail } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { canWriteRepo, logAutomation } from './automation';
import { recordAppWrites } from './github-notify';
import type { AppEnv, Env, Session } from './env';
import { settleStatus, writeField } from './handlers/items';
import { loadSpace, priorities, projectItemOf, sprints, statuses, toItem, type SpaceCtx } from './space';
import { transitionError } from './workflowGuard';
import { boardFieldChange, recordFieldChanges } from './field-history';

/** Issues one run may load (one GraphQL read for the space and these issues). */
const MAX_ITEMS = 10;

export async function loadRules(env: Env, spaceId: string): Promise<AutomationRule[]> {
	const r = await env.DB.prepare('select rules from automation_rules where space_id = ?1').bind(spaceId).first<{ rules: string }>();
	if (!r) return [];
	try {
		const list = JSON.parse(r.rules) as unknown[];
		return list.map((x) => AutomationRule.safeParse(x)).flatMap((x) => (x.success ? [x.data] : []));
	} catch {
		return [];
	}
}

/** What the query language needs from the space (statuses, priorities, sprints, work types, components). */
export function detailOf(s: SpaceCtx): SpaceDetail {
	return { id: s.row.id, key: s.row.key, name: s.config.name, config: s.config, statuses: statuses(s), priorities: priorities(s), sprints: sprints(s), repos: [] } as unknown as SpaceDetail;
}

/** An app event before it gets its actor and chain. */
export type RuleEventInput = Omit<RuleEvent, 'chain' | 'actor'>;
type Ev = RuleEventInput;

/** Run the space's rules for app events after the response, in the acting person's session. Never fails the request. */
export function rulesLater(c: Context<AppEnv>, session: Session, spaceId: string, events: Ev[]): void {
	if (!events.length) return;
	const p = runRules(c, session, spaceId, events.map((e) => ({ ...e, actor: session.user.login, chain: [] }))).catch((e) => console.warn('automation rules failed', String(e)));
	try {
		c.executionCtx.waitUntil(p);
	} catch {
		/* no execution context (unit tests): the promise still runs */
	}
}

const EVENT_TEXT: Record<AutomationEventKind, string> = {
	created: 'created',
	status_changed: 'status changed',
	assigned: 'assigned',
	field_changed: 'field changed',
	commented: 'comment added',
	pr_opened: 'pull request opened',
	pr_merged: 'pull request merged'
};

/**
 * Apply the rules to `events` as `session` (the actor). Returns the number of actions taken.
 * `as`: how the log names the actor ("alex", or "alex (GitHub event automation)").
 */
export async function runRules(c: Context<AppEnv>, session: Session, spaceId: string, events: RuleEvent[], as = session.user.login, loaded?: SpaceCtx): Promise<number> {
	const rules = await loadRules(c.env, spaceId);
	const kinds = new Set(events.map((e) => e.kind));
	if (!rules.some((r) => r.enabled && kinds.has(r.trigger.event))) return 0;
	const ids = [...new Set(events.map((e) => e.itemId))].slice(0, MAX_ITEMS);
	const s = loaded && ids.every((id) => loaded.issues[id]) ? loaded : await loadSpace(c, session, spaceId, ids);
	const space = detailOf(s);
	const byId = new Map(rules.map((r) => [r.id, r]));
	const items = new Map<string, Item>();
	const itemOf = (id: string): Item | null => {
		if (items.has(id)) return items.get(id)!;
		const issue = s.issues[id];
		const pi = issue ? projectItemOf(s, issue) : null;
		if (!issue || !pi) return null;
		const it = toItem(s.config, s.keyRepos, issue, pi);
		items.set(id, it);
		return it;
	};
	let budget = MAX_ACTIONS_PER_RUN;
	let taken = 0;
	const queue = [...events];
	while (queue.length) {
		const ev = queue.shift()!;
		const item = itemOf(ev.itemId);
		if (!item) continue;
		for (const rule of rules) {
			const ok = ruleApplies(rule, ev, byId);
			const label = `Rule "${rule.name}" on ${item.key}`;
			if (!ok.run) {
				// Only loop stops are worth a log line; other non-matches are the normal case.
				if (/^loop|^chain|^started by/.test(ok.reason) && rule.enabled && rule.trigger.event === ev.kind) await logAutomation(c.env, spaceId, label, 'skipped', `${ok.reason} (after ${EVENT_TEXT[ev.kind]})`);
				continue;
			}
			const cond = conditionMatches(rule, item, { space, me: session.user.login });
			if (cond.error) {
				await logAutomation(c.env, spaceId, label, 'skipped', `the condition has a problem: ${cond.error}`);
				continue;
			}
			if (!cond.ok) continue;
			const plan = planActions(rule, item, ev, space);
			if (!plan.length) continue;
			const issue = s.issues[item.id]!;
			if (!s.project.viewerCanUpdate || !canWriteRepo(s, issue.repository.nameWithOwner)) {
				await logAutomation(c.env, spaceId, label, 'skipped', `${session.user.login} cannot write to ${issue.repository.nameWithOwner}`);
				continue;
			}
			const done: string[] = [];
			const skipped: string[] = [];
			for (const p of plan) {
				if (budget <= 0) {
					skipped.push(`${p.text} (too many automated changes at once)`);
					continue;
				}
				// Made by the app: the github.com change reader skips it (github-notify.ts).
				await recordAppWrites(c.env, s.session.user.login, [{ issueId: item.id, kind: '*' }]);
				const why = await act(s, item, p, rule, (ch) => recordFieldChanges(c.env, spaceId, item.id, session, [ch]));
				if (why) {
					skipped.push(`${p.text} (${why})`);
					continue;
				}
				budget--;
				taken++;
				done.push(p.text);
				const next = followUps(p, ev, rule.id, session.user.login);
				if (next) queue.push(next);
			}
			if (done.length) await logAutomation(c.env, spaceId, label, 'done', `${done.join(', ')} as ${as} (after ${EVENT_TEXT[ev.kind]})`);
			if (skipped.length) await logAutomation(c.env, spaceId, label, 'skipped', skipped.join(', '));
		}
	}
	return taken;
}

/** Make one planned change. Returns why it was skipped, or null when done. Keeps `item` in step for later rules. */
async function act(s: SpaceCtx, item: Item, p: PlannedAction, rule: AutomationRule, record: (ch: ReturnType<typeof boardFieldChange>) => Promise<void>): Promise<string | null> {
	const issue = s.issues[item.id]!;
	const pi = projectItemOf(s, issue)!;
	const repo = issue.repository.nameWithOwner;
	if (p.kind === 'transition') {
		if (transitionError(s, item.type, item.statusId, p.statusId)) return 'the workflow does not allow that move';
		const change = await writeField(s, issue, pi, { field: 'status', value: p.statusId });
		if (change) await settleStatus(s, item.id, p.statusId, true);
		item.statusId = p.statusId;
		return null;
	}
	if (p.kind === 'field') {
		const w = { field: p.field, value: p.value } as FieldWrite;
		const ch = boardFieldChange(s, item, w);
		await writeField(s, issue, pi, w);
		await record(ch);
		if (p.field === 'priority') item.priorityId = p.value as string | null;
		else if (p.field === 'sprint') item.sprintId = p.value as string | null;
		else if (p.field === 'points') item.points = p.value as number | null;
		else item.dueDate = p.value as string | null;
		return null;
	}
	if (p.kind === 'assign') {
		await s.github.rest('PATCH', `/repos/${repo}/issues/${issue.number}`, { assignees: p.logins });
		item.assignees = p.logins.map((login) => ({ login, name: null, avatarUrl: null })) as Item['assignees'];
		return null;
	}
	if (p.kind === 'label') {
		await s.github.rest('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: [p.label] });
		item.labels = [...item.labels, { name: p.label, color: 'ededed' } as Item['labels'][number]];
		return null;
	}
	await s.github.rest('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: `${p.body}\n\n_Posted by the automation rule "${rule.name}"._` });
	return null;
}
