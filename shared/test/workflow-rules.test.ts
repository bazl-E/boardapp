import { describe, expect, it } from 'vitest';
import { assignOnMove, checkMove, mayMove, missingFields, pruneRules, repoRole, requiredFields, rulesFor, type MoveFacts, type TransitionRule } from '../src/workflow';
import { SpaceConfig } from '../src/domain';
import { defaultConfig } from '../src/config';

const rules: TransitionRule[] = [
	{ id: 'a', from: '*', to: 'done', require: ['resolution', 'comment'] },
	{ id: 'b', from: 'todo', to: 'doing', assign: { kind: 'mover' }, allow: { roles: ['maintain', 'admin'], users: ['Sam'] } },
	{ id: 'c', from: 'doing', to: 'review', types: ['Bug'], require: ['assignee'] }
];
const cfg = { workflow: { rules } };
const facts = (o: Partial<MoveFacts>): MoveFacts => ({
	type: 'Task',
	from: 'todo',
	to: 'doing',
	fromName: 'To Do',
	toName: 'Doing',
	toDone: false,
	role: 'write',
	login: 'alex',
	reporter: 'riya',
	hasAssignee: false,
	...o
});

describe('transition rules', () => {
	it('matches by from (or any), to and work type', () => {
		expect(rulesFor(cfg, 'Task', 'doing', 'done').map((r) => r.id)).toEqual(['a']);
		expect(rulesFor(cfg, 'Task', 'todo', 'doing').map((r) => r.id)).toEqual(['b']);
		expect(rulesFor(cfg, 'Task', 'doing', 'review')).toEqual([]);
		expect(rulesFor(cfg, 'bug', 'doing', 'review').map((r) => r.id)).toEqual(['c']);
		expect(rulesFor({ workflow: {} }, 'Task', 'todo', 'doing')).toEqual([]);
	});

	it('maps GitHub permissions to roles', () => {
		expect(repoRole('ADMIN')).toBe('admin');
		expect(repoRole('MAINTAIN')).toBe('maintain');
		expect(repoRole('WRITE')).toBe('write');
		expect(repoRole('TRIAGE')).toBeNull();
		expect(repoRole(null)).toBeNull();
	});

	it('who can move: a listed role or a named login (any case)', () => {
		const b = [rules[1]!];
		expect(mayMove(b, 'write', 'alex')).toBe(false);
		expect(mayMove(b, 'maintain', 'alex')).toBe(true);
		expect(mayMove(b, 'write', 'sam')).toBe(true);
		expect(mayMove(b, null, 'nobody')).toBe(false);
		expect(mayMove([rules[0]!], 'write', 'alex')).toBe(true);
	});

	it('assign on move: mover, reporter or a named person', () => {
		expect(assignOnMove([rules[1]!], 'alex', 'riya')).toBe('alex');
		expect(assignOnMove([{ ...rules[1]!, assign: { kind: 'reporter' } }], 'alex', 'riya')).toBe('riya');
		expect(assignOnMove([{ ...rules[1]!, assign: { kind: 'user', login: 'kim' } }], 'alex', 'riya')).toBe('kim');
		expect(assignOnMove([rules[0]!], 'alex', 'riya')).toBeNull();
	});

	it('required fields: resolution only for a done target, assignee skipped when set or auto-assigned', () => {
		expect(requiredFields([rules[0]!], { toDone: true, hasAssignee: false, autoAssign: null })).toEqual(['resolution', 'comment']);
		expect(requiredFields([rules[0]!], { toDone: false, hasAssignee: false, autoAssign: null })).toEqual(['comment']);
		expect(requiredFields([rules[2]!], { toDone: false, hasAssignee: true, autoAssign: null })).toEqual([]);
		expect(requiredFields([rules[2]!], { toDone: false, hasAssignee: false, autoAssign: 'alex' })).toEqual([]);
		expect(missingFields(['resolution', 'comment'], { resolution: 'completed', comment: '  ' })).toEqual(['comment']);
	});

	it('checkMove: forbidden, missing fields, then ok with the assignee to add', () => {
		const forbidden = checkMove(cfg, facts({}));
		expect(forbidden).toMatchObject({ ok: false, code: 'workflow_forbidden' });
		expect(!forbidden.ok && forbidden.message).toBe('Only maintain role, admin role and Sam can move items from "To Do" to "Doing"');
		expect(checkMove(cfg, facts({ role: 'admin' }))).toEqual({ ok: true, rules: [rules[1]], assign: 'alex' });
		const fields = checkMove(cfg, facts({ from: 'doing', to: 'done', toName: 'Done', toDone: true }));
		expect(fields).toMatchObject({ ok: false, code: 'workflow_fields', missing: ['resolution', 'comment'] });
		expect(!fields.ok && fields.message).toBe('Moving to "Done" needs a resolution and a comment. Open the item to add them.');
		expect(checkMove(cfg, facts({ from: 'doing', to: 'done', toDone: true, input: { resolution: 'not_planned', comment: 'dup' } }))).toMatchObject({ ok: true, assign: null });
		expect(checkMove(cfg, facts({ from: 'review', to: 'todo' }))).toEqual({ ok: true, rules: [], assign: null });
	});

	it('the config schema accepts rules (and older configs without them)', () => {
		const base = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
		expect(SpaceConfig.parse(base).workflow.rules).toBeUndefined();
		const withRules = { ...base, workflow: { ...base.workflow, rules } };
		expect(SpaceConfig.parse(withRules).workflow.rules).toHaveLength(3);
		expect(SpaceConfig.safeParse({ ...base, workflow: { ...base.workflow, rules: [{ id: 'x', from: '*', to: 'y', require: ['weather'] }] } }).success).toBe(false);
	});

	it('prunes rules that point at deleted statuses', () => {
		expect(pruneRules(rules, new Set(['todo', 'doing', 'done']))!.map((r) => r.id)).toEqual(['a', 'b']);
		expect(pruneRules(undefined, new Set())).toBeUndefined();
	});
});
