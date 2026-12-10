import { describe, expect, it } from 'vitest';
import { cleanRules, missingOnItem, missingRequiredFields, requiredFor, requiredMessage, type ItemValues } from '../src/fieldRules';
import { checkMove, type MoveFacts } from '../src/workflow';

const cfg = {
	fieldLayouts: {
		bug: { order: [], hidden: [], required: ['priority', 'assignee', 'labels', 'description', 'bogus'] },
		Story: { order: [], hidden: [], required: ['points', 'due', 'sprint', 'parent', 'components'] }
	}
};

describe('requiredFor', () => {
	it('matches the type case-insensitively and drops unknown names', () => {
		expect(requiredFor(cfg, 'Bug')).toEqual(['description', 'assignee', 'labels', 'priority']);
		expect(requiredFor(cfg, 'Task')).toEqual([]);
		expect(requiredFor(cfg, null)).toEqual([]);
		expect(requiredFor({}, 'Bug')).toEqual([]);
	});
});

describe('missingRequiredFields (create)', () => {
	it('lists what a new item lacks', () => {
		expect(missingRequiredFields(cfg, 'Bug', { body: '  ', labels: ['component:web', 'flagged'] })).toEqual(['description', 'assignee', 'labels', 'priority']);
		expect(missingRequiredFields(cfg, 'Bug', { body: 'Steps', assignees: ['sam'], labels: ['ui'], fields: [{ field: 'priority', value: 'p1' }] })).toEqual([]);
	});
	it('counts the default priority and the component lead as given', () => {
		const withDefaults = { ...cfg, defaultPriority: 'p2', components: { web: { lead: 'riya-k' } } };
		expect(missingRequiredFields(withDefaults, 'Bug', { body: 'x', labels: ['ui', 'component:web'] })).toEqual([]);
	});
	it('checks fields, parent and components', () => {
		expect(missingRequiredFields(cfg, 'story', { fields: [{ field: 'points', value: null }, { field: 'due', value: '2026-12-20' }] })).toEqual(['parent', 'sprint', 'points', 'components']);
		expect(
			missingRequiredFields(cfg, 'story', {
				parentId: 'I_1',
				labels: ['component:api'],
				fields: [
					{ field: 'points', value: 0 },
					{ field: 'due', value: '2026-12-20' },
					{ field: 'sprint', value: 's1' }
				]
			})
		).toEqual([]);
	});
});

describe('missingOnItem (moves)', () => {
	const item: ItemValues = { assignees: [], labels: [{ name: 'type:bug' }], parentId: null, sprintId: null, points: null, priorityId: null, dueDate: null };
	it('lists empty required fields and skips the description when the body is unknown', () => {
		expect(missingOnItem(cfg, 'Bug', item)).toEqual(['assignee', 'labels', 'priority']);
		expect(missingOnItem(cfg, 'Bug', { ...item, body: '' })).toEqual(['description', 'assignee', 'labels', 'priority']);
		expect(missingOnItem(cfg, 'Story', { ...item, points: 0, labels: [{ name: 'component:x' }] })).toEqual(['parent', 'sprint', 'due']);
	});
	it('words the message', () => {
		expect(requiredMessage(['priority'], 'Bug')).toBe('Priority is required for Bug items');
		expect(requiredMessage(['assignee', 'priority', 'due'], 'Bug')).toBe('Assignee, Priority and Due date are required for Bug items');
	});
});

describe('checkMove with required fields', () => {
	const facts = (o: Partial<MoveFacts>): MoveFacts => ({
		type: 'Bug',
		from: 'todo',
		to: 'done',
		fromName: 'To do',
		toName: 'Done',
		toDone: true,
		role: 'write',
		login: 'sam',
		reporter: null,
		hasAssignee: true,
		...o
	});
	it('blocks a move to done while required fields are empty', () => {
		const r = checkMove({ workflow: {} }, facts({ missingRequired: ['priority'] }));
		expect(r).toMatchObject({ ok: false, code: 'required_fields', required: ['priority'] });
		expect(r.ok ? '' : r.message).toBe('Priority is required for Bug items. Fill them in before moving to "Done".');
	});
	it('lets other moves through', () => {
		expect(checkMove({ workflow: {} }, facts({ toDone: false, missingRequired: ['priority'] })).ok).toBe(true);
		expect(checkMove({ workflow: {} }, facts({ missingRequired: [] })).ok).toBe(true);
	});
});

describe('cleanRules', () => {
	it('keeps known fields once and leaves out empty lists', () => {
		expect(cleanRules({ order: ['due'], hidden: [], required: ['due', 'due', 'reporter'], hideEmpty: ['x', 'labels'], main: [] }, ['due', 'labels'])).toEqual({
			order: ['due'],
			hidden: [],
			required: ['due'],
			hideEmpty: ['labels']
		});
	});
});
