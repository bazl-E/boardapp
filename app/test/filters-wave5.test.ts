// Wave 5 batch E: value counts in the Filter popover (row 20) and the Advanced tab's new fields and operators (row 22).
import { describe, expect, it } from 'vitest';
import { filterItems, type Item } from '@boardapp/shared';
import { countOf, valueCounts } from '../src/lib/filters/apply';
import { conditionReady, conditionToQuery, conditionsToFilter, filterToConditions, opsFor, valueKind, type Condition } from '../src/lib/filters/fields';
import { decodeFilter, encodeFilter, menuFilterCount } from '../src/lib/filterUrl';
import { compileMiniQuery } from '../src/lib/board';

let n = 0;
const mk = (p: Partial<Item>): Item =>
	({
		id: `I${++n}`,
		key: `APP-${n}`,
		title: `Item ${n}`,
		type: 'Task',
		statusId: 'st_todo',
		priorityId: null,
		sprintId: null,
		points: null,
		dueDate: null,
		assignees: [],
		labels: [],
		milestone: null,
		parentId: null,
		flagged: false,
		state: 'OPEN',
		stateReason: null,
		position: n,
		updatedAt: '2026-12-01T00:00:00Z',
		...p
	}) as Item;

const space = {
	statuses: [
		{ id: 'st_todo', name: 'To Do', category: 'todo' },
		{ id: 'st_done', name: 'Done', category: 'done' }
	],
	priorities: [{ id: 'pr_high', name: 'High' }],
	sprints: []
} as never;

describe('value counts (row 20)', () => {
	const a = mk({ type: 'Bug', assignees: [{ login: 'Ann' }], labels: [{ name: 'UX', color: 'fff' }, { name: 'component:Auth', color: 'fff' }], priorityId: 'pr_high', milestone: 'v1' });
	const b = mk({ type: 'Bug', assignees: [{ login: 'bob' }, { login: 'ann' }], labels: [{ name: 'flagged', color: 'f00' }], sprintId: 'it_1' });
	const c = mk({ statusId: 'st_done', author: { login: 'bob' } });
	const items = [a, b, c];
	const counts = valueCounts(items, 'bob');

	it('counts each value the way the filter matches it', () => {
		expect(countOf(counts, 'types', 'Bug')).toBe(2);
		expect(countOf(counts, 'types', 'Task')).toBe(1);
		expect(countOf(counts, 'statuses', 'st_todo')).toBe(2);
		expect(countOf(counts, 'priorities', 'none')).toBe(2);
		expect(countOf(counts, 'assignees', 'ann')).toBe(2);
		expect(countOf(counts, 'assignees', 'me')).toBe(1);
		expect(countOf(counts, 'assignees', 'unassigned')).toBe(1);
		expect(countOf(counts, 'labels', 'ux')).toBe(1);
		expect(countOf(counts, 'components', 'auth')).toBe(1);
		expect(countOf(counts, 'versions', 'V1')).toBe(1);
		expect(countOf(counts, 'versions', 'none')).toBe(2);
		expect(countOf(counts, 'sprints', 'none')).toBe(2);
		expect(countOf(counts, 'flagged', 'true')).toBe(1);
		expect(countOf(counts, 'reporters', 'me')).toBe(1);
		expect(countOf(counts, 'labels', 'nothing')).toBe(0);
	});

	it('agrees with filterItems for every counted value', () => {
		const ctx = { me: 'bob' };
		expect(filterItems(items, { types: ['bug'] }, ctx)).toHaveLength(countOf(counts, 'types', 'bug'));
		expect(filterItems(items, { assignees: ['me'] }, ctx)).toHaveLength(countOf(counts, 'assignees', 'me'));
		expect(filterItems(items, { versions: ['none'] }, ctx)).toHaveLength(countOf(counts, 'versions', 'none'));
		expect(filterItems(items, { flagged: true }, ctx)).toHaveLength(countOf(counts, 'flagged', 'true'));
	});
});

describe('Advanced tab fields and operators (row 22)', () => {
	const opts = () => [];
	const show = (_f: string, v: string) => v;
	const one = (c: Condition, join: 'and' | 'or' = 'and') => conditionsToFilter([c], join, opts, show);

	it('offers operators by value kind', () => {
		expect(opsFor('summary')).toEqual(['contains', 'notContains']);
		expect(opsFor('due')).toEqual(['is', 'before', 'after', 'empty', 'notEmpty']);
		expect(opsFor('points')).toEqual(['is', 'gt', 'lt', 'empty', 'notEmpty']);
		expect(opsFor('status')).toEqual(['is', 'isNot']);
		expect(opsFor('assignee')).toContain('empty');
		expect(valueKind('cf:F_n', 'NUMBER')).toBe('number');
		expect(valueKind('cf:F_t', 'SINGLE_SELECT')).toBe('option');
		expect(opsFor('cf:F_env', valueKind('cf:F_env', 'TEXT'))).toContain('contains');
	});

	it('text, date, number and empty rows become query text', () => {
		expect(conditionToQuery({ field: 'summary', op: 'contains', value: 'login "x"' })).toBe('summary ~ "login \\"x\\""');
		expect(conditionToQuery({ field: 'text', op: 'notContains', value: 'draft' })).toBe('text !~ "draft"');
		expect(conditionToQuery({ field: 'due', op: 'before', value: '2026-12-10' })).toBe('due < 2026-12-10');
		expect(conditionToQuery({ field: 'created', op: 'after', value: '2026-12-31' })).toBe('created >= 2027-01-01');
		expect(conditionToQuery({ field: 'updated', op: 'is', value: '2026-12-01' })).toBe('updated = 2026-12-01');
		expect(conditionToQuery({ field: 'points', op: 'gt', value: '3' })).toBe('storyPoints > 3');
		expect(conditionToQuery({ field: 'points', op: 'lt', value: '2.5' })).toBe('storyPoints < 2.5');
		expect(conditionToQuery({ field: 'assignee', op: 'empty', value: '' })).toBe('assignee is EMPTY');
		expect(conditionToQuery({ field: 'version', op: 'notEmpty', value: '' })).toBe('fixVersion is not EMPTY');
		expect(one({ field: 'points', op: 'gt', value: '3' })).toEqual({ query: 'storyPoints > 3' });
	});

	it('incomplete rows are skipped', () => {
		expect(conditionReady({ field: 'due', op: 'before', value: 'soon' })).toBe(false);
		expect(conditionReady({ field: 'points', op: 'gt', value: 'x' })).toBe(false);
		expect(conditionReady({ field: 'due', op: 'empty', value: '' })).toBe(true);
		expect(one({ field: 'summary', op: 'contains', value: '  ' })).toEqual({});
	});

	it('custom field rows become field rules and survive the URL', () => {
		const f = conditionsToFilter(
			[
				{ field: 'cf:F_env', op: 'contains', value: 'prod' },
				{ field: 'cf:F_team', op: 'empty', value: '' },
				{ field: 'type', op: 'is', value: 'Bug' }
			],
			'and',
			() => ['Bug', 'Task'],
			show,
			(fl) => valueKind(fl, fl === 'cf:F_env' ? 'TEXT' : 'SINGLE_SELECT')
		);
		expect(f).toEqual({ fieldRules: [{ field: 'F_env', op: 'contains', value: 'prod' }, { field: 'F_team', op: 'empty' }], types: ['Bug'] });
		const back = decodeFilter(encodeFilter(f));
		expect(back.fieldRules).toEqual(f.fieldRules);
		expect(menuFilterCount(back)).toBe(2);
		expect(filterToConditions(back)).toContainEqual({ field: 'cf:F_team', op: 'empty', value: '' });
	});

	it('mixed AND rows: facets plus a query; OR across fields is one query', () => {
		const rows: Condition[] = [
			{ field: 'type', op: 'is', value: 'Bug' },
			{ field: 'due', op: 'empty', value: '' }
		];
		expect(conditionsToFilter(rows, 'and', () => ['Bug', 'Task'], show)).toEqual({ query: 'due is EMPTY', types: ['Bug'] });
		expect(conditionsToFilter(rows, 'or', () => ['Bug', 'Task'], show)).toEqual({ query: 'type = "Bug" OR due is EMPTY' });
	});

	it('the generated queries run on items', () => {
		const items = [mk({ title: 'Login page', points: 5, dueDate: '2026-12-08' }), mk({ title: 'Docs', points: 1 })];
		const run = (q: string) => items.filter(compileMiniQuery(q, space, undefined, items)).map((i) => i.title);
		expect(run(conditionToQuery({ field: 'summary', op: 'contains', value: 'login' })!)).toEqual(['Login page']);
		expect(run(conditionToQuery({ field: 'points', op: 'gt', value: '2' })!)).toEqual(['Login page']);
		expect(run(conditionToQuery({ field: 'due', op: 'empty', value: '' })!)).toEqual(['Docs']);
		expect(run(conditionToQuery({ field: 'due', op: 'after', value: '2026-12-07' })!)).toEqual(['Login page']);
		expect(run(conditionToQuery({ field: 'due', op: 'after', value: '2026-12-08' })!)).toEqual([]);
		expect(run(conditionToQuery({ field: 'due', op: 'before', value: '2026-12-08' })!)).toEqual([]);
		expect(run(conditionToQuery({ field: 'due', op: 'is', value: '2026-12-08' })!)).toEqual(['Login page']);
	});
});
