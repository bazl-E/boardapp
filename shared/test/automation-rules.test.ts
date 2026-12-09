import { describe, expect, it } from 'vitest';
import { AutomationRule, dryRun, followUps, MAX_DEPTH, planActions, ruleApplies, ruleProblems, conditionMatches, type RuleEvent } from '../src/automationRules';
import type { Item, SpaceDetail } from '../src/domain';

const space = {
	id: 'sp',
	key: 'APP',
	name: 'App',
	statuses: [
		{ id: 's_todo', name: 'To Do', color: 'GRAY', category: 'todo' },
		{ id: 's_prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
		{ id: 's_rev', name: 'In Review', color: 'PURPLE', category: 'inprogress' },
		{ id: 's_done', name: 'Done', color: 'GREEN', category: 'done' }
	],
	priorities: [
		{ id: 'p_high', name: 'High', color: 'ORANGE' },
		{ id: 'p_low', name: 'Low', color: 'BLUE' }
	],
	sprints: [{ id: 'it_1', title: 'APP Sprint 1', startDate: '2026-12-01', duration: 14, state: 'active' }],
	config: { workTypes: { mode: 'native', levels: { Epic: 1, Task: 0, Bug: 0, Subtask: -1 } }, components: {} }
} as unknown as SpaceDetail;

const item = (p: Partial<Item> & Record<string, unknown> = {}): Item & { author?: { login: string } | null } =>
	({
		id: 'I1',
		key: 'APP-1',
		title: 'Crash on save',
		type: 'Bug',
		statusId: 's_todo',
		priorityId: null,
		sprintId: null,
		points: null,
		dueDate: null,
		assignees: [],
		labels: [],
		milestone: null,
		parentId: null,
		state: 'OPEN',
		position: 0,
		updatedAt: '2026-12-01T00:00:00Z',
		author: { login: 'riya-k' },
		...p
	}) as Item & { author?: { login: string } | null };

const rule = (p: Partial<AutomationRule> = {}): AutomationRule =>
	AutomationRule.parse({ id: 'r1', name: 'Rule', enabled: true, trigger: { event: 'created' }, condition: '', actions: [{ kind: 'comment', body: 'Thanks!' }], ...p });
const ev = (p: Partial<RuleEvent> = {}): RuleEvent => ({ kind: 'created', itemId: 'I1', actor: 'alex-dev', chain: [], ...p });
const byId = (...rs: AutomationRule[]) => new Map(rs.map((r) => [r.id, r]));

describe('triggers', () => {
	it('each event starts only the rules for it', () => {
		for (const kind of ['created', 'status_changed', 'assigned', 'field_changed', 'commented', 'pr_opened', 'pr_merged'] as const) {
			const r = rule({ trigger: { event: kind } });
			expect(ruleApplies(r, ev({ kind }), byId(r))).toEqual({ run: true });
			const other = kind === 'created' ? 'commented' : 'created';
			expect(ruleApplies(r, ev({ kind: other }), byId(r))).toEqual({ run: false, reason: 'different event' });
		}
	});
	it('status changed can name the status; field changed can name the field', () => {
		const r = rule({ trigger: { event: 'status_changed', toStatus: 's_done' } });
		expect(ruleApplies(r, ev({ kind: 'status_changed', statusId: 's_done' }), byId(r)).run).toBe(true);
		expect(ruleApplies(r, ev({ kind: 'status_changed', statusId: 's_prog' }), byId(r))).toEqual({ run: false, reason: 'different status' });
		const f = rule({ trigger: { event: 'field_changed', field: 'priority' } });
		expect(ruleApplies(f, ev({ kind: 'field_changed', field: 'priority' }), byId(f)).run).toBe(true);
		expect(ruleApplies(f, ev({ kind: 'field_changed', field: 'due' }), byId(f))).toEqual({ run: false, reason: 'different field' });
	});
	it('a rule that is off never runs', () => {
		const r = rule({ enabled: false });
		expect(ruleApplies(r, ev(), byId(r))).toEqual({ run: false, reason: 'rule is off' });
	});
});

describe('conditions', () => {
	it('match with the query language, and a broken query never matches', () => {
		const ctx = { space, me: 'alex-dev' };
		expect(conditionMatches(rule({ condition: 'type = Bug AND status = "To Do"' }), item(), ctx)).toEqual({ ok: true });
		expect(conditionMatches(rule({ condition: 'type = Task' }), item(), ctx)).toEqual({ ok: false });
		const bad = conditionMatches(rule({ condition: 'status = Nowhere' }), item(), ctx);
		expect(bad.ok).toBe(false);
		expect(bad.error).toMatch(/Unknown status 'Nowhere'/);
	});
});

describe('actions', () => {
	const plan = (actions: AutomationRule['actions'], it = item()) => planActions(rule({ actions }), it, { actor: 'alex-dev' }, space);
	it('set field, with names in the text, skipped when already set', () => {
		expect(plan([{ kind: 'set_field', field: 'priority', value: 'p_high' }])).toEqual([{ kind: 'field', field: 'priority', value: 'p_high', text: 'set Priority to High' }]);
		expect(plan([{ kind: 'set_field', field: 'sprint', value: 'it_1' }])[0]!.text).toBe('set Sprint to APP Sprint 1');
		expect(plan([{ kind: 'set_field', field: 'points', value: 3 }])[0]!.text).toBe('set Story points to 3');
		expect(plan([{ kind: 'set_field', field: 'due', value: null }], item({ dueDate: '2026-12-31' }))[0]!.text).toBe('set Due date to nothing');
		expect(plan([{ kind: 'set_field', field: 'priority', value: 'p_high' }], item({ priorityId: 'p_high' }))).toEqual([]);
	});
	it('assign a login, the reporter, the actor or nobody', () => {
		expect(plan([{ kind: 'assign', to: '@sam-ortiz' }])).toEqual([{ kind: 'assign', logins: ['sam-ortiz'], text: 'assign sam-ortiz' }]);
		expect(plan([{ kind: 'assign', to: '@reporter' }])[0]).toMatchObject({ logins: ['riya-k'] });
		expect(plan([{ kind: 'assign', to: '@actor' }])[0]).toMatchObject({ logins: ['alex-dev'] });
		const assigned = item({ assignees: [{ login: 'alex-dev', name: null, avatarUrl: null }] as Item['assignees'] });
		expect(plan([{ kind: 'assign', to: '@actor' }], assigned)).toEqual([]);
		expect(plan([{ kind: 'assign', to: '@none' }], assigned)).toEqual([{ kind: 'assign', logins: [], text: 'unassign everyone' }]);
		expect(plan([{ kind: 'assign', to: '@none' }])).toEqual([]);
	});
	it('add a label (once), comment, transition (unless already there)', () => {
		expect(plan([{ kind: 'add_label', label: 'triage' }])).toEqual([{ kind: 'label', label: 'triage', text: 'add the label triage' }]);
		expect(plan([{ kind: 'add_label', label: 'Triage' }], item({ labels: [{ name: 'triage', color: 'ededed' }] as Item['labels'] }))).toEqual([]);
		expect(plan([{ kind: 'comment', body: 'Looking into it' }])).toEqual([{ kind: 'comment', body: 'Looking into it', text: 'add a comment' }]);
		expect(plan([{ kind: 'transition', statusId: 's_prog' }])).toEqual([{ kind: 'transition', statusId: 's_prog', text: 'move to In Progress' }]);
		expect(plan([{ kind: 'transition', statusId: 's_todo' }])).toEqual([]);
	});
});

describe('loop protection', () => {
	it("a rule's changes do not start other rules unless it allows that", () => {
		const a = rule({ id: 'a', trigger: { event: 'created' }, actions: [{ kind: 'transition', statusId: 's_prog' }] });
		const b = rule({ id: 'b', trigger: { event: 'status_changed' } });
		const next = followUps({ kind: 'transition', statusId: 's_prog', text: '' }, ev(), 'a', 'alex-dev')!;
		expect(next).toMatchObject({ kind: 'status_changed', statusId: 's_prog', chain: ['a'] });
		expect(ruleApplies(b, next, byId(a, b))).toEqual({ run: false, reason: 'started by another rule that does not trigger others' });
		const a2 = { ...a, triggersOthers: true };
		expect(ruleApplies(b, next, byId(a2, b))).toEqual({ run: true });
	});
	it('a rule never runs twice in one chain (A moves to Review, B moves back, A would move again)', () => {
		const a = rule({ id: 'a', triggersOthers: true, trigger: { event: 'status_changed', toStatus: 's_prog' }, actions: [{ kind: 'transition', statusId: 's_rev' }] });
		const b = rule({ id: 'b', triggersOthers: true, trigger: { event: 'status_changed', toStatus: 's_rev' }, actions: [{ kind: 'transition', statusId: 's_prog' }] });
		const rules = byId(a, b);
		const e1 = ev({ kind: 'status_changed', statusId: 's_prog' });
		expect(ruleApplies(a, e1, rules).run).toBe(true);
		const e2 = followUps({ kind: 'transition', statusId: 's_rev', text: '' }, e1, 'a', 'alex-dev')!;
		expect(ruleApplies(b, e2, rules).run).toBe(true);
		const e3 = followUps({ kind: 'transition', statusId: 's_prog', text: '' }, e2, 'b', 'alex-dev')!;
		expect(ruleApplies(a, e3, rules)).toEqual({ run: false, reason: 'loop: this rule already ran in this chain' });
	});
	it(`chains stop after ${MAX_DEPTH} rules`, () => {
		const rs = ['a', 'b', 'c', 'd'].map((id) => rule({ id, triggersOthers: true, trigger: { event: 'commented' } }));
		const deep = ev({ kind: 'commented', chain: ['a', 'b', 'c'] });
		expect(ruleApplies(rs[3]!, deep, byId(...rs))).toEqual({ run: false, reason: `chain longer than ${MAX_DEPTH} rules` });
	});
	it('labels cause no follow-up event; comments, assignments and fields do', () => {
		expect(followUps({ kind: 'label', label: 'x', text: '' }, ev(), 'a', 'z')).toBeNull();
		expect(followUps({ kind: 'comment', body: 'x', text: '' }, ev(), 'a', 'z')?.kind).toBe('commented');
		expect(followUps({ kind: 'assign', logins: ['x'], text: '' }, ev(), 'a', 'z')?.kind).toBe('assigned');
		expect(followUps({ kind: 'assign', logins: [], text: '' }, ev(), 'a', 'z')).toBeNull();
		expect(followUps({ kind: 'field', field: 'due', value: null, text: '' }, ev(), 'a', 'z')).toMatchObject({ kind: 'field_changed', field: 'due' });
	});
});

describe('problems and dry run', () => {
	it('names unknown statuses, options, bad queries and logins', () => {
		const r = rule({
			trigger: { event: 'status_changed', toStatus: 's_gone' },
			condition: 'status = Nowhere',
			actions: [
				{ kind: 'transition', statusId: 's_gone' },
				{ kind: 'set_field', field: 'priority', value: 'p_none' },
				{ kind: 'set_field', field: 'due', value: 'soon' },
				{ kind: 'assign', to: 'not a login' }
			]
		});
		expect(ruleProblems(r, space)).toEqual([
			'The trigger names a status this space does not have.',
			expect.stringMatching(/^Condition: Unknown status 'Nowhere'/),
			'A transition names a status this space does not have.',
			'Set priority names an unknown priority.',
			'Due date must be a date like 2026-12-31.',
			'"not a login" is not a GitHub login.'
		]);
	});
	it('lists the items the rule would change and how, without changing anything', () => {
		const items = [item(), item({ id: 'I2', key: 'APP-2', title: 'Typo', type: 'Task' }), item({ id: 'I3', key: 'APP-3', title: 'Done bug', priorityId: 'p_high', labels: [{ name: 'triage', color: 'x' }] as Item['labels'] })];
		const r = rule({ condition: 'type = Bug', actions: [{ kind: 'set_field', field: 'priority', value: 'p_high' }, { kind: 'add_label', label: 'triage' }] });
		expect(dryRun(r, items, space, { space }, 'alex-dev')).toEqual({
			checked: 3,
			matches: [{ key: 'APP-1', title: 'Crash on save', actions: ['set Priority to High', 'add the label triage'] }],
			problems: []
		});
		expect(dryRun(rule({ condition: 'status = Nowhere' }), items, space, { space }, 'x').problems).toHaveLength(1);
	});
});
