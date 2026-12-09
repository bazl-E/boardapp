import { describe, expect, it } from 'vitest';
import type { Item, Sprint, StatusOption, WorkingDays } from '../src/domain';
import { factsFor, itemFacts } from '../src/reports/aggregate';
import { burndownCsv, defaultBurndownSprint, sprintBurndown } from '../src/reports/burndown';
import { ALL_DAYS, calendar, parseDates, workingDaysBetween, workingDaysLeft, workingDaysOf, workingDuration } from '../src/reports/workdays';
import type { ItemHistory } from '../src/reports/history';

const D = 86_400_000;
// 2026-11-02 is a Monday.
const MON = Date.parse('2026-11-02T00:00:00Z');
const at = (day: number, h = 12) => new Date(MON + day * D + h * 3600_000).toISOString();
const WEEK: WorkingDays = { weekdays: [1, 2, 3, 4, 5], nonWorking: [] };

const STATUSES: StatusOption[] = [
	{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ id: 'done', name: 'Done', color: 'GREEN', category: 'done' }
];
const SPRINT: Sprint = { id: 's1', title: 'Sprint 1', startDate: '2026-11-02', duration: 14, state: 'active', goal: null, completedAt: null };

function item(n: number, p: Partial<Item> = {}): Item {
	return {
		id: `I${n}`, projectItemId: `P${n}`, repo: 'R', repoName: 'o/r', number: n, key: `APP-${n}`, title: `Item ${n}`, type: 'Task',
		statusId: 'todo', priorityId: null, sprintId: 's1', points: 3, dueDate: null, assignees: [], labels: [], milestone: null, parentId: null,
		subIssues: { total: 0, completed: 0 }, flagged: false, state: 'OPEN', stateReason: null, position: n, updatedAt: at(0), createdAt: at(-3), ...p
	};
}
const hist = (id: string, createdAt: string, events: ItemHistory['events']): ItemHistory => ({ id, createdAt, closedAt: null, events, truncated: false });

describe('working days', () => {
	it('counts weekdays and skips holidays', () => {
		const days = workingDaysBetween({ ...WEEK, nonWorking: ['2026-11-04'] }, '2026-11-02', '2026-11-15');
		expect(days).toEqual(['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']);
		expect(calendar(WEEK).isWorking('2026-11-07')).toBe(false);
		expect(calendar({ weekdays: [], nonWorking: [] }).isWorking('2026-11-07')).toBe(true);
	});
	it('days left counts working days, and calendar days over the end', () => {
		expect(workingDaysLeft(WEEK, '2026-11-12', '2026-11-15')).toBe(2);
		expect(workingDaysLeft(ALL_DAYS, '2026-11-12', '2026-11-15')).toBe(4);
		expect(workingDaysLeft(WEEK, '2026-11-17', '2026-11-15')).toBe(-2);
	});
	it('working duration leaves out weekends', () => {
		// Friday noon to Monday noon: half of Friday and half of Monday.
		const fri = MON + 4 * D + 12 * 3600_000;
		expect(workingDuration(WEEK, fri, fri + 3 * D)).toBeCloseTo(1);
		expect(workingDuration(ALL_DAYS, fri, fri + 3 * D)).toBeCloseTo(3);
		expect(workingDuration(WEEK, fri, fri)).toBe(0);
	});
	it('parses typed dates', () => {
		expect(parseDates('2026-12-25, 2026-12-24\n2026-02-30 xmas 2026-12-25')).toEqual({ dates: ['2026-12-24', '2026-12-25'], bad: ['2026-02-30', 'xmas'] });
	});
	it('a space without working days counts every day', () => {
		expect(workingDaysOf({})).toBe(ALL_DAYS);
		expect(workingDaysOf({ workingDays: WEEK })).toBe(WEEK);
	});
	it('cycle time uses working time when working days are given', () => {
		const it1 = item(1, { statusId: 'done', state: 'CLOSED' });
		// In progress Friday noon, done Monday noon.
		const h = hist('I1', at(-3), [
			{ t: 'status', at: at(4), from: 'To Do', to: 'In Progress' },
			{ t: 'status', at: at(7), from: 'In Progress', to: 'Done' }
		]);
		expect(itemFacts(it1, h, STATUSES, MON + 20 * D).cycleDays).toBeCloseTo(3);
		expect(itemFacts(it1, h, STATUSES, MON + 20 * D, WEEK).cycleDays).toBeCloseTo(1);
	});
});

describe('sprint burndown', () => {
	const NOW = MON + 8 * D + 15 * 3600_000; // Tuesday of week two, afternoon
	const items = [
		item(1, { statusId: 'done', state: 'CLOSED', points: 5 }),
		item(2, { points: 3 }),
		item(3, { points: 2, createdAt: at(2) }), // added on Wednesday
		item(4, { points: 8, sprintId: 's2' }), // other sprint
		item(5, { points: null })
	];
	const history = new Map<string, ItemHistory>([['I1', hist('I1', at(-3), [{ t: 'status', at: at(1), from: 'To Do', to: 'Done' }])]]);
	const facts = factsFor(items, history, STATUSES, NOW);

	it('remaining points per working day, ideal line and scope added', () => {
		const b = sprintBurndown(SPRINT, items, facts, WEEK, NOW);
		expect(b.points.map((p) => p.day)).toEqual(workingDaysBetween(WEEK, '2026-11-02', '2026-11-15'));
		expect(b.initial).toBe(8);
		expect(b.scope).toBe(10);
		expect(b.remaining).toBe(5);
		expect(b.points.slice(0, 4).map((p) => p.remaining)).toEqual([8, 3, 5, 5]);
		expect(b.points[0]!.ideal).toBe(8);
		expect(b.points[9]!.ideal).toBe(0);
		expect(b.points[6]!.remaining).toBe(5); // Tuesday of week two is today
		expect(b.points[7]!.remaining).toBeNull(); // still to come
		expect(b.changes).toEqual([{ day: '2026-11-04', added: 2 }]);
		expect(burndownCsv(b)[0]).toEqual(['Day', 'Remaining points', 'Ideal', 'Added', 'Done']);
	});
	it('counts items when asked', () => {
		const b = sprintBurndown(SPRINT, items, facts, WEEK, NOW, 'count');
		expect(b.initial).toBe(3);
		expect(b.scope).toBe(4);
		expect(b.remaining).toBe(3);
	});
	it('every day counts without working days', () => {
		expect(sprintBurndown(SPRINT, items, facts, ALL_DAYS, NOW).points).toHaveLength(14);
		// A calendar with no working weekday still draws the sprint.
		expect(sprintBurndown(SPRINT, items, facts, { weekdays: [], nonWorking: [] }, NOW).points).toHaveLength(14);
	});
	it('an item created on a weekend rolls to Monday', () => {
		const late = [item(9, { createdAt: at(5), points: 1 })];
		const b = sprintBurndown(SPRINT, late, factsFor(late, new Map(), STATUSES, NOW), WEEK, NOW);
		expect(b.changes).toEqual([{ day: '2026-11-09', added: 1 }]);
	});
	it('picks the active sprint, else the latest started one', () => {
		expect(defaultBurndownSprint([SPRINT], NOW)?.id).toBe('s1');
		const closed = { ...SPRINT, state: 'closed' as const };
		expect(defaultBurndownSprint([closed, { ...SPRINT, id: 'f', startDate: '2027-01-01', state: 'future' }], NOW)?.id).toBe('s1');
		expect(defaultBurndownSprint([], NOW)).toBeNull();
	});
});
