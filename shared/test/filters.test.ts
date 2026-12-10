import { describe, expect, it } from 'vitest';
import type { Item } from '../src/domain';
import {
	decodeRule,
	displayLabels,
	encodeRule,
	filterItems,
	isDateFilter,
	isFieldLabel,
	isFilterEmpty,
	parsePoints,
	resolutionOf,
	ruleMatches,
	weekRange,
	type FieldRule
} from '../src/filters';

const NOW = new Date('2026-12-09T12:00:00Z'); // a Wednesday
let n = 0;
const mk = (p: Partial<Item>): Item => ({
	id: `I${++n}`,
	projectItemId: `PI${n}`,
	repo: 'R1',
	repoName: 'o/web',
	number: n,
	key: `APP-${n}`,
	title: `Item ${n}`,
	type: 'Task',
	statusId: 's1',
	priorityId: null,
	sprintId: null,
	points: null,
	dueDate: null,
	assignees: [],
	labels: [],
	milestone: null,
	parentId: null,
	subIssues: { total: 0, completed: 0 },
	flagged: false,
	state: 'OPEN',
	stateReason: null,
	position: n,
	updatedAt: '2026-12-01T00:00:00Z',
	...p
});

const a = mk({ title: 'Login page', assignees: [{ login: 'ann' }], type: 'Story', priorityId: 'p1', labels: [{ name: 'component:Auth', color: 'fff' }], sprintId: 'sp1', dueDate: '2026-12-08' });
const b = mk({ title: 'Crash on start', assignees: [{ login: 'Bob' }], type: 'Bug', labels: [{ name: 'flagged', color: 'f00' }], milestone: 'v1.0', parentId: a.id, dueDate: '2026-12-13', updatedAt: '2026-12-09T08:00:00Z' });
const c = mk({ title: 'Docs', statusId: 's2' });
const all = [a, b, c];
const ctx = { me: 'bob', now: NOW };
const keys = (l: Item[]) => l.map((i) => i.id);

describe('filters', () => {
	it('empty filter returns everything', () => {
		expect(filterItems(all, {}, ctx)).toBe(all);
	});
	it('text matches title and key', () => {
		expect(keys(filterItems(all, { text: 'login' }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { text: c.key.toLowerCase() }, ctx))).toEqual([c.id]);
	});
	it('assignees with me and unassigned', () => {
		expect(keys(filterItems(all, { assignees: ['me'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { assignees: ['unassigned', 'ann'] }, ctx))).toEqual([a.id, c.id]);
	});
	it('type, label, priority, status', () => {
		expect(keys(filterItems(all, { types: ['bug'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { labels: ['FLAGGED'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { priorities: ['none'] }, ctx))).toEqual([b.id, c.id]);
		expect(keys(filterItems(all, { statuses: ['s2'] }, ctx))).toEqual([c.id]);
	});
	it('epic, component, version, sprint', () => {
		expect(keys(filterItems(all, { parents: [a.id] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { components: ['auth'] }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { versions: ['v1.0'] }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { versions: ['none'] }, ctx))).toEqual([a.id, c.id]);
		expect(keys(filterItems(all, { sprints: ['none'] }, ctx))).toEqual([b.id, c.id]);
	});
	it('flagged', () => {
		expect(keys(filterItems(all, { flagged: true }, ctx))).toEqual([b.id]);
		expect(keys(filterItems(all, { flagged: false }, ctx))).toEqual([a.id, c.id]);
	});
	it('due dates', () => {
		expect(weekRange('2026-12-09')).toEqual({ start: '2026-12-07', end: '2026-12-13' });
		expect(keys(filterItems(all, { due: ['overdue'] }, ctx))).toEqual([a.id]);
		expect(keys(filterItems(all, { due: ['thisWeek'] }, ctx))).toEqual([a.id, b.id]);
		expect(keys(filterItems(all, { due: ['none'] }, ctx))).toEqual([c.id]);
	});
	it('recently updated', () => {
		expect(keys(filterItems(all, { recentlyUpdated: true }, ctx))).toEqual([b.id]);
	});
	it('facets are ANDed', () => {
		expect(keys(filterItems(all, { assignees: ['ann', 'bob'], types: ['Bug'] }, ctx))).toEqual([b.id]);
	});
});

describe('Jira filters: reporter, created, updated, resolution, watching, story points', () => {
	const r1 = mk({ author: { login: 'ann' }, createdAt: '2026-12-09T09:00:00Z', updatedAt: '2026-12-09T10:00:00Z', watching: true, points: 3 });
	const r2 = mk({ author: { login: 'Bob' }, createdAt: '2026-12-05T09:00:00Z', updatedAt: '2026-11-20T10:00:00Z', state: 'CLOSED', stateReason: 'COMPLETED', points: 8 });
	const r3 = mk({ author: null, createdAt: '2026-11-01T09:00:00Z', state: 'CLOSED', stateReason: 'NOT_PLANNED' });
	const r4 = mk({ state: 'CLOSED', stateReason: 'DUPLICATE', points: 1 }); // no author, createdAt or watching (the Worker's list)
	const set = [r1, r2, r3, r4];
	const run = (f: Parameters<typeof filterItems>[1]) => keys(filterItems(set, f, ctx));

	it('reporter, with me', () => {
		expect(run({ reporters: ['ann'] })).toEqual([r1.id]);
		expect(run({ reporters: ['me'] })).toEqual([r2.id]);
		expect(run({ reporters: ['ann', 'bob'] })).toEqual([r1.id, r2.id]);
	});
	it('created: today, last 7 and 30 days, custom range', () => {
		expect(run({ created: 'today' })).toEqual([r1.id]);
		expect(run({ created: 'last7' })).toEqual([r1.id, r2.id]);
		expect(run({ created: 'last30' })).toEqual([r1.id, r2.id]);
		expect(run({ created: '2026-11-01..2026-12-05' })).toEqual([r2.id, r3.id]);
		expect(run({ created: '..2026-11-30' })).toEqual([r3.id]);
		expect(run({ created: 'bogus' })).toEqual([]);
	});
	it('updated', () => {
		expect(run({ updated: 'today' })).toEqual([r1.id]);
		expect(run({ updated: '2026-11-15..2026-11-25' })).toEqual([r2.id]);
	});
	it('resolution', () => {
		expect(run({ resolutions: ['unresolved'] })).toEqual([r1.id]);
		expect(run({ resolutions: ['done'] })).toEqual([r2.id]);
		expect(run({ resolutions: ['wontDo', 'duplicate'] })).toEqual([r3.id, r4.id]);
		expect(resolutionOf({ state: 'CLOSED', stateReason: null })).toBe('done');
	});
	it('watching', () => {
		expect(run({ watching: true })).toEqual([r1.id]);
	});
	it('story points: none and ranges', () => {
		expect(run({ points: 'none' })).toEqual([r3.id]);
		expect(run({ points: '2..5' })).toEqual([r1.id]);
		expect(run({ points: '3..' })).toEqual([r1.id, r2.id]);
		expect(run({ points: '..1' })).toEqual([r4.id]);
		expect(parsePoints('..')).toBeNull();
		expect(parsePoints('x')).toBeNull();
	});
	it('the new facets count for emptiness', () => {
		expect(isFilterEmpty({ watching: true })).toBe(false);
		expect(isFilterEmpty({ points: 'none' })).toBe(false);
		expect(isFilterEmpty({ created: 'today' })).toBe(false);
		expect(isFilterEmpty({ reporters: [] })).toBe(true);
	});
	it('date filter syntax', () => {
		expect(isDateFilter('last7')).toBe(true);
		expect(isDateFilter('2026-12-01..')).toBe(true);
		expect(isDateFilter('..')).toBe(false);
		expect(isDateFilter('2026-1-1..')).toBe(false);
	});
});

describe('field labels are not label chips', () => {
	it('hides type:*, component:* and flagged', () => {
		expect(isFieldLabel('type:Bug')).toBe(true);
		expect(isFieldLabel('Component:Auth')).toBe(true);
		expect(isFieldLabel('flagged')).toBe(true);
		expect(isFieldLabel('frontend')).toBe(false);
		expect(isFieldLabel('typeface')).toBe(false);
		const ls = [{ name: 'type:Story' }, { name: 'ux' }, { name: 'component:billing' }, { name: 'flagged' }];
		expect(displayLabels(ls).map((l) => l.name)).toEqual(['ux']);
	});
});

describe('custom field rules (Advanced tab, wave 5)', () => {
	const x = mk({ custom: { F_env: 'Production EU', F_n: 5, F_d: '2026-12-05', F_team: 'o_web' } });
	const y = mk({ custom: { F_env: 'staging', F_n: 2 } });
	const z = mk({});
	const list = [x, y, z];
	const run = (r: FieldRule) => keys(filterItems(list, { fieldRules: [r] }, ctx));

	it('each operator', () => {
		expect(run({ field: 'F_env', op: 'contains', value: 'prod' })).toEqual([x.id]);
		expect(run({ field: 'F_env', op: 'notContains', value: 'prod' })).toEqual([y.id, z.id]);
		expect(run({ field: 'F_env', op: 'is', value: 'STAGING' })).toEqual([y.id]);
		expect(run({ field: 'F_env', op: 'isNot', value: 'staging' })).toEqual([x.id, z.id]);
		expect(run({ field: 'F_n', op: 'gt', value: '3' })).toEqual([x.id]);
		expect(run({ field: 'F_n', op: 'lt', value: '3' })).toEqual([y.id]);
		expect(run({ field: 'F_n', op: 'gt', value: 'abc' })).toEqual([]);
		expect(run({ field: 'F_d', op: 'before', value: '2026-12-06' })).toEqual([x.id]);
		expect(run({ field: 'F_d', op: 'after', value: '2026-12-05' })).toEqual([]);
		expect(run({ field: 'F_d', op: 'after', value: '2026-12-04' })).toEqual([x.id]);
		expect(run({ field: 'F_team', op: 'empty' })).toEqual([y.id, z.id]);
		expect(run({ field: 'F_team', op: 'notEmpty' })).toEqual([x.id]);
	});

	it('rules are ANDed and count as a filter', () => {
		expect(isFilterEmpty({ fieldRules: [] })).toBe(true);
		expect(isFilterEmpty({ fieldRules: [{ field: 'F_n', op: 'empty' }] })).toBe(false);
		const both: FieldRule[] = [
			{ field: 'F_n', op: 'notEmpty' },
			{ field: 'F_env', op: 'contains', value: 'stag' }
		];
		expect(keys(filterItems(list, { fieldRules: both }, ctx))).toEqual([y.id]);
		expect(ruleMatches(undefined, { field: 'a', op: 'is', value: '' })).toBe(false);
	});

	it('round-trips through the URL form', () => {
		const r: FieldRule = { field: 'F~x', op: 'contains', value: 'a,b~c' };
		expect(decodeRule(encodeRule(r))).toEqual(r);
		expect(decodeRule(encodeRule({ field: 'F', op: 'empty' }))).toEqual({ field: 'F', op: 'empty' });
		expect(decodeRule('F~bogus~1')).toBeNull();
		expect(decodeRule('nope')).toBeNull();
	});
});
