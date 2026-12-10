// Wave 5 batch D, list and backlog logic: new columns, date buckets, "+" per group, paging, chart counts,
// format rules, the saved list view, backlog view helpers, sprint times.
import { describe, expect, it } from 'vitest';
import type { CustomField, FormatRule, Item } from '@boardapp/shared';
import { allColumns, cleanColumns, clampWidth, makeComparator, parseSort, resolutionOf, shiftColumn } from '../src/lib/list/columns';
import { cellText, chartCounts, createdBucket, dueBucket, groupCreateValues, groupRows, pageInfo, rowsAsCsvRows } from '../src/lib/list/view';
import { describeRule, formatFor, matches, ruleValid } from '../src/lib/list/formatRules';
import { applyViewParams, baseView, compactView, DEFAULT_VIEW, loadPersonal, normalizeView, sameView, savePersonal, urlHasView } from '../src/lib/list/listView';
import { commitmentDelta, epicDrop, stepRank, toCsv, typeBreakdown, visibleSprints } from '../src/lib/backlog/bulk';
import { localParts, toIsoAt } from '../src/lib/sprint/times';

let n = 0;
function item(p: Partial<Item>): Item {
	n++;
	return {
		id: `I_${n}`, projectItemId: `PVTI_${n}`, repo: 'R', repoName: 'acme/web', number: n, key: `APP-${n}`, title: `Item ${n}`, type: 'Task',
		statusId: 'st_todo', priorityId: null, sprintId: null, points: null, dueDate: null, assignees: [], labels: [], milestone: null, parentId: null,
		subIssues: { total: 0, completed: 0 }, flagged: false, state: 'OPEN', stateReason: null, position: n, updatedAt: '2026-12-09T00:00:00Z', ...p
	};
}
const space = {
	statuses: [
		{ id: 'st_todo', name: 'To Do', category: 'todo' as const, color: 'GRAY' },
		{ id: 'st_done', name: 'Done', category: 'done' as const, color: 'GREEN' }
	],
	priorities: [{ id: 'p_hi', name: 'High' }, { id: 'p_lo', name: 'Low' }],
	sprints: [{ id: 's1', title: 'Sprint 1', startDate: '2026-12-01', duration: 14, state: 'active' }]
} as never;
const label = (name: string) => ({ name, color: 'ededed' });
const fields: CustomField[] = [
	{ id: 'F_start', name: 'Start date', dataType: 'DATE' },
	{ id: 'F_team', name: 'Team', dataType: 'SINGLE_SELECT', options: [{ id: 'o_a', name: 'Alpha', color: 'BLUE' }, { id: 'o_b', name: 'Beta', color: 'RED' }] }
];
// Wednesday 10 December 2026, noon UTC.
const NOW = Date.parse('2026-12-10T12:00:00Z');

describe('list columns (rows 101, 105)', () => {
	it('offers the new built-in columns and Project fields (start date by name, others as cf:)', () => {
		const ids = allColumns(fields).map((c) => c.id);
		for (const id of ['reporter', 'resolution', 'created', 'resolved', 'components', 'affects', 'startDate', 'subtasks']) expect(ids).toContain(id);
		expect(ids).toContain('cf:F_team');
		expect(ids).not.toContain('cf:F_start');
	});
	it('reads the new cells', () => {
		const it = item({
			author: { login: 'riya', name: null, avatarUrl: null },
			createdAt: '2026-12-01T10:00:00Z',
			closedAt: '2026-12-05T10:00:00Z',
			state: 'CLOSED',
			stateReason: 'NOT_PLANNED',
			labels: [label('ux'), label('component:api'), label('affects:1.0')],
			subIssues: { total: 4, completed: 1 },
			custom: { F_start: '2026-12-02', F_team: 'o_b' }
		});
		expect(cellText(it, 'reporter', space, new Map(), fields)).toBe('riya');
		expect(cellText(it, 'created', space, new Map(), fields)).toBe('2026-12-01');
		expect(cellText(it, 'resolved', space, new Map(), fields)).toBe('2026-12-05');
		expect(cellText(it, 'resolution', space, new Map(), fields)).toBe("Won't do");
		expect(cellText(it, 'components', space, new Map(), fields)).toBe('api');
		expect(cellText(it, 'affects', space, new Map(), fields)).toBe('1.0');
		expect(cellText(it, 'subtasks', space, new Map(), fields)).toBe('1/4');
		expect(cellText(it, 'startDate', space, new Map(), fields)).toBe('2026-12-02');
		expect(cellText(it, 'cf:F_team', space, new Map(), fields)).toBe('Beta');
		expect(resolutionOf(item({}))).toBe('Unresolved');
	});
	it('sorts by created, and by a single select field in option order', () => {
		const a = item({ createdAt: '2026-12-03T00:00:00Z', custom: { F_team: 'o_b' } });
		const b = item({ createdAt: '2026-12-01T00:00:00Z', custom: { F_team: 'o_a' } });
		const c = item({});
		expect([a, b, c].sort(makeComparator(parseSort('created'), space, new Map(), fields)).map((x) => x.id)).toEqual([b.id, a.id, c.id]);
		expect([a, b, c].sort(makeComparator(parseSort('-cf:F_team'), space, new Map(), fields)).map((x) => x.id)).toEqual([a.id, b.id, c.id]);
	});
	it('cleans saved columns, keeps cf ids, moves and clamps (row 104)', () => {
		expect(cleanColumns(['status', 'cf:F_team', 'bogus', 'status'])).toEqual(['key', 'title', 'status', 'cf:F_team']);
		expect(shiftColumn(['key', 'title', 'status'], 'status', -1)).toEqual(['key', 'status', 'title']);
		expect(shiftColumn(['key', 'title'], 'key', -1)).toEqual(['key', 'title']);
		expect(clampWidth(10)).toBe(60);
		expect(clampWidth(5000)).toBe(800);
	});
});

describe('grouping (row 111)', () => {
	it('due buckets: overdue (open), past (done), today, this week, next week, later, none', () => {
		expect(dueBucket(item({ dueDate: '2026-12-01' }), NOW)).toBe('overdue');
		expect(dueBucket(item({ dueDate: '2026-12-01', state: 'CLOSED' }), NOW)).toBe('past');
		expect(dueBucket(item({ dueDate: '2026-12-10' }), NOW)).toBe('today');
		expect(dueBucket(item({ dueDate: '2026-12-13' }), NOW)).toBe('this-week');
		expect(dueBucket(item({ dueDate: '2026-12-15' }), NOW)).toBe('next-week');
		expect(dueBucket(item({ dueDate: '2027-01-15' }), NOW)).toBe('later');
		expect(dueBucket(item({}), NOW)).toBe('');
	});
	it('created buckets', () => {
		expect(createdBucket(item({ createdAt: '2026-12-10T01:00:00Z' }), NOW)).toBe('today');
		expect(createdBucket(item({ createdAt: '2026-12-09T01:00:00Z' }), NOW)).toBe('yesterday');
		expect(createdBucket(item({ createdAt: '2026-12-07T01:00:00Z' }), NOW)).toBe('this-week');
		expect(createdBucket(item({ createdAt: '2026-12-02T01:00:00Z' }), NOW)).toBe('last-week');
		expect(createdBucket(item({ createdAt: '2026-11-02T01:00:00Z' }), NOW)).toBe('older');
	});
	it('groups by due date in bucket order, by label under the first label', () => {
		const rows = [item({ dueDate: '2027-02-01' }), item({}), item({ dueDate: '2026-12-01' })];
		expect(groupRows(rows, 'due', space, NOW).map((g) => g.name)).toEqual(['Overdue', 'Due later', 'No due date']);
		const byLabel = groupRows([item({ labels: [label('ux'), label('api')] }), item({ labels: [label('flagged')] })], 'labels', space, NOW);
		expect(byLabel.map((g) => g.name)).toEqual(['api', 'No labels']);
	});
	it('"+" on a group creates with its value; date buckets have none', () => {
		expect(groupCreateValues('status', 'st_done')).toEqual({ fields: [{ field: 'status', value: 'st_done' }] });
		expect(groupCreateValues('assignee', 'riya')).toEqual({ fields: [], assignees: ['riya'] });
		expect(groupCreateValues('labels', 'ux')).toEqual({ fields: [], labels: ['ux'] });
		expect(groupCreateValues('type', 'Bug')).toEqual({ fields: [], type: 'Bug' });
		expect(groupCreateValues('sprint', '')).toEqual({ fields: [] });
		expect(groupCreateValues('due', 'today')).toBeNull();
	});
});

describe('paging, export and chart (rows 116, 118, 119)', () => {
	it('pages of 50 with what is left', () => {
		expect(pageInfo(120, 50)).toEqual({ shown: 50, total: 120, more: 50 });
		expect(pageInfo(120, 100)).toEqual({ shown: 100, total: 120, more: 20 });
		expect(pageInfo(30, 50)).toEqual({ shown: 30, total: 30, more: 0 });
	});
	it('CSV rows of the shown columns, quoted', () => {
		const csv = toCsv(rowsAsCsvRows([item({ title: 'Say "hi", then go' })], [{ id: 'key', label: 'Key' }, { id: 'title', label: 'Summary' }], space));
		expect(csv.split('\r\n')[0]).toBe('Key,Summary');
		expect(csv.split('\r\n')[1]).toMatch(/^APP-\d+,"Say ""hi"", then go"$/);
	});
	it('counts by a column: option order, multi-value columns count each value, empty last', () => {
		const rows = [item({ statusId: 'st_done' }), item({}), item({}), item({ statusId: null })];
		expect(chartCounts(rows, 'status', space)).toEqual([
			{ label: 'To Do', count: 2 },
			{ label: 'Done', count: 1 },
			{ label: 'None', count: 1 }
		]);
		const people = [item({ assignees: [{ login: 'a', name: null, avatarUrl: null }, { login: 'b', name: null, avatarUrl: null }] }), item({ assignees: [{ login: 'a', name: null, avatarUrl: null }] }), item({})];
		expect(chartCounts(people, 'assignee', space)).toEqual([
			{ label: 'a', count: 2 },
			{ label: 'b', count: 1 },
			{ label: 'Unassigned', count: 1 }
		]);
	});
});

describe('format rules (row 115)', () => {
	const rule = (p: Partial<FormatRule>): FormatRule => ({ id: 'r', field: 'priority', op: 'is', value: 'High', color: 'red', target: 'row', ...p });
	it('matches text, lists, numbers and dates', () => {
		expect(matches(rule({}), item({ priorityId: 'p_hi' }), space)).toBe(true);
		expect(matches(rule({}), item({ priorityId: 'p_lo' }), space)).toBe(false);
		expect(matches(rule({ op: 'is_not' }), item({ priorityId: 'p_lo' }), space)).toBe(true);
		expect(matches(rule({ field: 'labels', value: 'UX' }), item({ labels: [label('api'), label('ux')] }), space)).toBe(true);
		expect(matches(rule({ field: 'title', op: 'contains', value: 'login' }), item({ title: 'Fix Login page' }), space)).toBe(true);
		expect(matches(rule({ field: 'points', op: 'gt', value: '5' }), item({ points: 8 }), space)).toBe(true);
		expect(matches(rule({ field: 'points', op: 'gt', value: '5' }), item({}), space)).toBe(false);
		expect(matches(rule({ field: 'assignee', op: 'empty' }), item({}), space)).toBe(true);
		expect(matches(rule({ field: 'due', op: 'overdue' }), item({ dueDate: '2026-12-01' }), space, new Map(), [], '2026-12-10')).toBe(true);
		expect(matches(rule({ field: 'due', op: 'overdue' }), item({ dueDate: '2026-12-01', state: 'CLOSED' }), space, new Map(), [], '2026-12-10')).toBe(false);
		expect(matches(rule({ field: 'due', op: 'before', value: '2026-12-05' }), item({ dueDate: '2026-12-01' }), space)).toBe(true);
	});
	it('first row rule wins; cell rules colour their own column', () => {
		const rules = [rule({ id: '1', color: 'yellow' }), rule({ id: '2', color: 'red' }), rule({ id: '3', field: 'status', value: 'To Do', target: 'cell', color: 'blue' })];
		expect(formatFor(rules, item({ priorityId: 'p_hi' }), space)).toEqual({ row: 'yellow', cells: { status: 'blue' } });
		expect(formatFor(rules, item({ statusId: 'st_done' }), space)).toEqual({ row: null, cells: {} });
	});
	it('validates and describes rules', () => {
		expect(ruleValid({ field: 'priority', op: 'is', value: '' })).toBe(false);
		expect(ruleValid({ field: 'priority', op: 'empty' })).toBe(true);
		expect(ruleValid({ field: 'title', op: 'overdue' })).toBe(false);
		expect(describeRule(rule({}))).toBe('Priority is High: red row');
	});
});

describe('saved list view (row 112)', () => {
	const memory = () => {
		const m = new Map<string, string>();
		return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
	};
	it('personal beats shared beats default', () => {
		const shared = { columns: ['key', 'title', 'status'] };
		expect(baseView(null, {}).source).toBe('default');
		expect(baseView(null, { listView: shared }).view.columns).toEqual(['key', 'title', 'status']);
		expect(baseView(normalizeView({ columns: ['key', 'title'] }), { listView: shared })).toMatchObject({ source: 'personal', view: { columns: ['key', 'title'] } });
	});
	it('compares views, saves and loads them, reads the older column-only save', () => {
		expect(sameView(DEFAULT_VIEW, normalizeView({}))).toBe(true);
		expect(sameView(DEFAULT_VIEW, normalizeView({ widths: { title: 300 } }))).toBe(false);
		expect(sameView(normalizeView({ widths: { a: 100, b: 200 } }), normalizeView({ widths: { b: 200, a: 100 } }))).toBe(true);
		const s = memory();
		s.setItem('boardapp.list.columns.APP', JSON.stringify(['status']));
		expect(loadPersonal('APP', s)?.columns).toEqual(['key', 'title', 'status']);
		savePersonal('APP', normalizeView({ columns: ['key', 'title'], group: 'status', rules: [{ id: 'r', field: 'status', op: 'empty', color: 'gray', target: 'row' }] }), s);
		expect(s.m.has('boardapp.list.columns.APP')).toBe(false);
		expect(loadPersonal('APP', s)).toMatchObject({ group: 'status', rules: [{ id: 'r' }] });
		savePersonal('APP', null, s);
		expect(loadPersonal('APP', s)).toBeNull();
		expect(loadPersonal('APP', { getItem: () => { throw new Error('blocked'); } })).toBeNull();
	});
	it('keeps the stored view small and maps it to URL params', () => {
		expect(compactView(normalizeView({ columns: ['key', 'title'] }))).toEqual({ columns: ['key', 'title'] });
		const sp = applyViewParams(new URLSearchParams('q=x&sort=key'), normalizeView({ group: 'status', hideDone: true }));
		expect(sp.toString()).toBe('q=x&group=status&done=hide');
		expect(urlHasView(new URLSearchParams('q=x'))).toBe(false);
		expect(urlHasView(new URLSearchParams('nest=1'))).toBe(true);
	});
});

describe('backlog helpers (rows 158, 172, 173, 174)', () => {
	it('moves one place inside a list', () => {
		const l = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		expect(stepRank(l, 'a', -1)).toBeNull();
		expect(stepRank(l, 'b', -1)).toEqual({ afterItemId: null });
		expect(stepRank(l, 'c', -1)).toEqual({ afterItemId: 'a' });
		expect(stepRank(l, 'a', 1)).toEqual({ afterItemId: 'b' });
		expect(stepRank(l, 'c', 1)).toBeNull();
	});
	it('hides empty future sprints only when asked', () => {
		const sp = [{ id: 'a', state: 'active' }, { id: 'f1', state: 'future' }, { id: 'f2', state: 'future' }];
		const count = (id: string) => (id === 'f2' ? 3 : 0);
		expect(visibleSprints(sp, count, true).map((s) => s.id)).toEqual(['a', 'f1', 'f2']);
		expect(visibleSprints(sp, count, false).map((s) => s.id)).toEqual(['a', 'f2']);
	});
	it('commitment against now, and the work type mix', () => {
		expect(commitmentDelta({ points: 8, count: 3 }, { points: 11, count: 4 }, false)).toEqual({ start: 8, now: 11, delta: 3 });
		expect(commitmentDelta({ points: 8, count: 3 }, { points: 11, count: 2 }, true)).toEqual({ start: 3, now: 2, delta: -1 });
		expect(commitmentDelta(null, { points: 1, count: 1 }, false)).toBeNull();
		expect(typeBreakdown([{ type: 'Bug' }, { type: 'Story' }, { type: 'Story' }, { type: null }])).toEqual([
			{ type: 'Story', count: 2 },
			{ type: 'Bug', count: 1 },
			{ type: null, count: 1 }
		]);
	});
	it('epic drop gives the new order and the epic it goes after', () => {
		expect(epicDrop(['a', 'b', 'c'], 'c', 'a')).toEqual({ order: ['c', 'a', 'b'], afterItemId: null });
		expect(epicDrop(['a', 'b', 'c'], 'a', 'c')).toEqual({ order: ['b', 'c', 'a'], afterItemId: 'c' });
		expect(epicDrop(['a', 'b'], 'a', 'a')).toBeNull();
	});
});

describe('sprint times (row 165)', () => {
	it('round-trips local date and time', () => {
		const iso = toIsoAt('2026-12-14', '09:30');
		expect(localParts(iso)).toEqual({ date: '2026-12-14', time: '09:30' });
	});
});
