import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/config';
import { applyTemplate, BUILT_IN_TEMPLATES, TemplateBody, templateFromSpace } from '../src/templates';
import type { SpaceConfig, StatusOption, Priority } from '../src/domain';

const statuses: StatusOption[] = [
	{ id: 's1', name: 'Open', color: 'GRAY', category: 'todo' },
	{ id: 's2', name: 'Doing', color: 'BLUE', category: 'inprogress' },
	{ id: 's3', name: 'Shipped', color: 'GREEN', category: 'done' }
];
const priorities: Priority[] = [
	{ id: 'p1', name: 'Urgent', color: 'RED' },
	{ id: 'p2', name: 'Normal', color: 'YELLOW' }
];

function spaceConfig(): SpaceConfig {
	const c = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'kanban' });
	c.statusMeta = { s1: { category: 'todo' }, s2: { category: 'inprogress' }, s3: { category: 'done' } };
	c.workflow = { mode: 'restricted', transitions: [{ from: 's1', to: 's2' }, { from: 's2', to: 's3', name: 'Ship' }, { from: '*', to: 's1' }], global: ['s3'] };
	c.boards[0]!.columns = [
		{ name: 'Open', statuses: ['s1'], min: null, max: null },
		{ name: 'Work', statuses: ['s2', 's3'], min: 1, max: 3 }
	];
	c.boards[0]!.swimlanes = { by: 'assignee' };
	c.defaultPriority = 'p2';
	c.automation = { prOpened: 's2', prMerged: 's3', actor: { login: 'alex', consentedAt: '2026-12-01' } };
	c.smartCommits = true;
	c.features = { sprints: false };
	return c;
}

describe('space templates', () => {
	it('built-in templates are valid, and Bug tracking brings a restricted workflow and two fields', () => {
		for (const t of BUILT_IN_TEMPLATES) expect(TemplateBody.safeParse(t.body).success).toBe(true);
		expect(BUILT_IN_TEMPLATES.map((t) => t.name)).toEqual(['Scrum', 'Kanban', 'Bug tracking']);
		const bugs = BUILT_IN_TEMPLATES[2]!.body;
		expect(bugs.workflow.mode).toBe('restricted');
		expect(bugs.fields.map((f) => f.name)).toEqual(['Severity', 'Environment']);
	});

	it('a space becomes a template by names, without automation or the board query', () => {
		const t = templateFromSpace({ config: { ...spaceConfig(), boards: [{ ...spaceConfig().boards[0]!, filter: 'assignee = me' }] }, statuses, priorities }, [
			{ id: 'F1', name: 'Team', dataType: 'SINGLE_SELECT', options: [{ id: 'a', name: 'Red', color: 'RED' }, { id: 'b', name: 'Blue', color: 'BLUE' }] },
			{ id: 'F2', name: 'Iteration', dataType: 'ITERATION' }
		]);
		expect(TemplateBody.parse(t)).toBeTruthy();
		expect(t.statuses.map((s) => s.name)).toEqual(['Open', 'Doing', 'Shipped']);
		expect(t.workflow.transitions).toEqual([{ from: 'Open', to: 'Doing' }, { from: 'Doing', to: 'Shipped', name: 'Ship' }, { from: '*', to: 'Open' }]);
		expect(t.workflow.global).toEqual(['Shipped']);
		expect(t.board.columns).toEqual([
			{ name: 'Open', statuses: ['Open'], min: null, max: null },
			{ name: 'Work', statuses: ['Doing', 'Shipped'], min: 1, max: 3 }
		]);
		expect('filter' in t.board).toBe(false);
		expect(t.defaultPriority).toBe('Normal');
		expect(t.fields).toEqual([{ name: 'Team', dataType: 'SINGLE_SELECT', options: ['Red', 'Blue'] }]);
		expect(JSON.stringify(t)).not.toMatch(/alex|prOpened/);
	});

	it('applying a template maps names to the new Project option ids and turns automation off', () => {
		const t = templateFromSpace({ config: spaceConfig(), statuses, priorities });
		const fresh = defaultConfig({ key: 'NEW', name: 'New', defaultRepo: 'R2', type: 'scrum' });
		fresh.automation = { prOpened: 'x', prMerged: 'y' };
		const out = applyTemplate(fresh, t, new Map([['open', 'n1'], ['doing', 'n2'], ['shipped', 'n3']]), new Map([['urgent', 'q1'], ['normal', 'q2']]));
		expect(out.key).toBe('NEW');
		expect(out.statusMeta).toEqual({ n1: { category: 'todo' }, n2: { category: 'inprogress' }, n3: { category: 'done' } });
		expect(out.workflow).toEqual({ mode: 'restricted', transitions: [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3', name: 'Ship' }, { from: '*', to: 'n1' }], global: ['n3'] });
		expect(out.boards[0]).toMatchObject({ id: 'b1', name: 'NEW board', type: 'kanban', filter: '', swimlanes: { by: 'assignee' }, columns: [{ statuses: ['n1'] }, { statuses: ['n2', 'n3'], max: 3 }] });
		expect(out.defaultPriority).toBe('q2');
		expect(out.automation).toEqual({ prOpened: null, prMerged: null });
		expect(out.smartCommits).toBe(false);
		expect(out.features).toEqual({ sprints: false });
	});
	it('workflow rules and field layouts travel with the template, rules by status name', () => {
		const c = spaceConfig();
		c.workflow.rules = [
			{ id: 'r1', from: 's1', to: 's2', require: ['assignee'], allow: { roles: ['maintain'], users: ['sam'] } },
			{ id: 'r2', from: '*', to: 's3', require: ['resolution', 'comment'], assign: { kind: 'reporter' } },
			{ id: 'gone', from: 's9', to: 's3' }
		];
		c.fieldLayouts = { Bug: { order: ['priority', 'assignee'], hidden: ['points'] } };
		const t = templateFromSpace({ config: c, statuses, priorities });
		expect(TemplateBody.parse(t)).toBeTruthy();
		expect(t.workflow.rules).toEqual([
			{ id: 'r1', from: 'Open', to: 'Doing', require: ['assignee'], allow: { roles: ['maintain'], users: ['sam'] } },
			{ id: 'r2', from: '*', to: 'Shipped', require: ['resolution', 'comment'], assign: { kind: 'reporter' } }
		]);
		expect(t.fieldLayouts).toEqual({ Bug: { order: ['priority', 'assignee'], hidden: ['points'] } });
		const fresh = defaultConfig({ key: 'NEW', name: 'New', defaultRepo: 'R2', type: 'scrum' });
		const out = applyTemplate(fresh, t, new Map([['open', 'n1'], ['doing', 'n2'], ['shipped', 'n3']]), new Map());
		expect(out.workflow.rules).toEqual([
			{ id: 'r1', from: 'n1', to: 'n2', require: ['assignee'], allow: { roles: ['maintain'], users: ['sam'] } },
			{ id: 'r2', from: '*', to: 'n3', require: ['resolution', 'comment'], assign: { kind: 'reporter' } }
		]);
		expect(out.fieldLayouts).toEqual(t.fieldLayouts);
		// A space without them makes a template without them (older templates still parse).
		const plain = templateFromSpace({ config: spaceConfig(), statuses, priorities });
		expect('rules' in plain.workflow).toBe(false);
		expect('fieldLayouts' in plain).toBe(false);
	});
});
