import { describe, expect, it } from 'vitest';
import type { Item, Sprint, StatusOption } from '../src/domain';
import type { ItemHistory } from '../src/reports/history';
import {
	avgTimeInStatus,
	createdVsResolved,
	cumulativeFlow,
	daysBetween,
	factsFor,
	filterItems,
	itemFacts,
	ME,
	NONE,
	resolveRange,
	sprintStats,
	statusBreakdown,
	summarize,
	workload
} from '../src/reports/aggregate';
import { csvCell, exportName, flowCsv, itemsCsv, sprintCsv, statusCsv, toCsv, workloadCsv } from '../src/reports/csv';

const D = 86_400_000;
const T0 = Date.parse('2026-11-01T00:00:00Z');
const at = (day: number, h = 12) => new Date(T0 + day * D + h * 3600_000).toISOString();
const NOW = T0 + 30 * D;

const STATUSES: StatusOption[] = [
	{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ id: 'done', name: 'Done', color: 'GREEN', category: 'done' }
];
const SPRINTS: Sprint[] = [
	{ id: 's1', title: 'Sprint 1', startDate: '2026-11-01', duration: 14, state: 'closed', goal: null, completedAt: null },
	{ id: 's2', title: 'Sprint 2', startDate: '2026-11-15', duration: 14, state: 'active', goal: null, completedAt: null },
	{ id: 's3', title: 'Sprint 3', startDate: '2026-11-29', duration: 14, state: 'future', goal: null, completedAt: null }
];
const user = (login: string) => ({ login, name: null, avatarUrl: null });

function item(n: number, p: Partial<Item> = {}): Item {
	return {
		id: `I${n}`,
		projectItemId: `P${n}`,
		repo: 'R',
		repoName: 'o/r',
		number: n,
		key: `APP-${n}`,
		title: `Item ${n}`,
		type: 'Task',
		statusId: 'todo',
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
		updatedAt: at(0),
		createdAt: at(0),
		...p
	};
}
const hist = (id: string, createdAt: string, events: ItemHistory['events']): ItemHistory => ({ id, createdAt, closedAt: null, events, truncated: false });

describe('itemFacts', () => {
	it('cycle time runs from the first in-progress to done', () => {
		const it1 = item(1, { statusId: 'done', state: 'CLOSED' });
		const h = hist('I1', at(0), [
			{ t: 'status', at: at(2), from: 'To Do', to: 'In Progress' },
			{ t: 'status', at: at(5), from: 'In Progress', to: 'Done' },
			{ t: 'closed', at: at(5) }
		]);
		const f = itemFacts(it1, h, STATUSES, NOW);
		expect(f.started).toBe(Date.parse(at(2)));
		expect(f.resolved).toBe(Date.parse(at(5)));
		expect(f.cycleDays).toBeCloseTo(3);
		expect(f.inStatus.todo).toBe(2 * D);
		expect(f.inStatus.prog).toBe(3 * D);
		expect(f.inStatus.done).toBe(NOW - Date.parse(at(5)));
	});

	it('a reopen counts time again and resolves at the last done', () => {
		const it1 = item(1, { statusId: 'done', state: 'CLOSED' });
		const h = hist('I1', at(0), [
			{ t: 'status', at: at(1), from: 'To Do', to: 'In Progress' },
			{ t: 'status', at: at(3), from: 'In Progress', to: 'Done' },
			{ t: 'closed', at: at(3) },
			{ t: 'reopened', at: at(4) },
			{ t: 'status', at: at(4), from: 'Done', to: 'In Progress' },
			{ t: 'status', at: at(6), from: 'In Progress', to: 'Done' }
		]);
		const f = itemFacts(it1, h, STATUSES, NOW);
		expect(f.inStatus.prog).toBe(4 * D);
		expect(f.inStatus.done).toBe(1 * D + (NOW - Date.parse(at(6))));
		expect(f.resolved).toBe(Date.parse(at(6)));
		expect(f.cycleDays).toBeCloseTo(5);
	});

	it('an item moved out of done is not resolved', () => {
		const f = itemFacts(item(1, { statusId: 'prog' }), hist('I1', at(0), [
			{ t: 'status', at: at(1), from: 'To Do', to: 'Done' },
			{ t: 'status', at: at(2), from: 'Done', to: 'In Progress' }
		]), STATUSES, NOW);
		expect(f.resolved).toBeNull();
		expect(f.cycleDays).toBeNull();
	});

	it('without history the item sits in its current status; a close event resolves a done item', () => {
		const f = itemFacts(item(1, { statusId: 'todo' }), undefined, STATUSES, NOW);
		expect(f.segments).toHaveLength(1);
		expect(f.inStatus.todo).toBe(NOW - T0 - 12 * 3600_000);
		const g = itemFacts(item(2, { statusId: 'done', state: 'CLOSED' }), hist('I2', at(0), [{ t: 'closed', at: at(4) }]), STATUSES, NOW);
		expect(g.resolved).toBe(Date.parse(at(4)));
		expect(g.cycleDays).toBeNull();
	});

	it('maps status names case-insensitively and keeps the live status last', () => {
		const f = itemFacts(item(1, { statusId: 'prog' }), hist('I1', at(0), [{ t: 'status', at: at(1), from: 'to do', to: 'DONE' }]), STATUSES, NOW);
		expect(f.segments.map((s) => s.statusId)).toEqual(['todo', 'prog']);
	});
});

describe('filters', () => {
	const items = [
		item(1, { assignees: [user('ana')], sprintId: 's1', labels: [{ name: 'ux', color: 'fff' }], priorityId: 'hi' }),
		item(2, { assignees: [], sprintId: null, type: 'Bug' }),
		item(3, { assignees: [user('bo'), user('ana')], sprintId: 's2', statusId: 'done' })
	];
	const ids = (xs: Item[]) => xs.map((x) => x.id);
	it('= keeps any match, != drops', () => {
		expect(ids(filterItems(items, { assignee: { op: '=', values: [ME] } }, 'ana'))).toEqual(['I1', 'I3']);
		expect(ids(filterItems(items, { assignee: { op: '=', values: [NONE] } }, 'ana'))).toEqual(['I2']);
		expect(ids(filterItems(items, { assignee: { op: '!=', values: ['bo'] } }, null))).toEqual(['I1', 'I2']);
		expect(ids(filterItems(items, { sprint: { op: '=', values: [NONE, 's2'] } }, null))).toEqual(['I2', 'I3']);
		expect(ids(filterItems(items, { type: { op: '=', values: ['Bug'] }, status: { op: '!=', values: ['done'] } }, null))).toEqual(['I2']);
		expect(ids(filterItems(items, { label: { op: '=', values: ['ux'] }, priority: { op: '=', values: ['hi'] } }, null))).toEqual(['I1']);
	});
	it('empty clauses are ignored', () => {
		expect(filterItems(items, { assignee: { op: '=', values: [] } }, null)).toHaveLength(3);
	});
});

describe('ranges', () => {
	it('presets', () => {
		expect(resolveRange('7d', SPRINTS, NOW)).toEqual({ from: '2026-11-25', to: '2026-12-01' });
		expect(resolveRange('this-sprint', SPRINTS, NOW)).toEqual({ from: '2026-11-15', to: '2026-11-28' });
		expect(resolveRange('last-sprint', SPRINTS, NOW)).toEqual({ from: '2026-11-01', to: '2026-11-14' });
		expect(resolveRange('custom', SPRINTS, NOW, { from: '2026-11-10', to: '2026-11-03' })).toEqual({ from: '2026-11-03', to: '2026-11-10' });
		expect(resolveRange('this-sprint', [], NOW).to).toBe('2026-12-01');
		expect(daysBetween('2026-11-30', '2026-12-02')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
	});
});

describe('charts', () => {
	const items = [
		item(1, { statusId: 'done', state: 'CLOSED', sprintId: 's1', points: 3, assignees: [user('ana')] }),
		item(2, { statusId: 'prog', sprintId: 's1', points: 5, assignees: [user('ana'), user('bo')], createdAt: at(3) }),
		item(3, { statusId: 'todo', sprintId: 's2', points: 2, createdAt: at(10) }),
		item(4, { statusId: 'done', state: 'CLOSED', sprintId: 's2', points: 8, assignees: [user('bo')], createdAt: at(10) })
	];
	const history = new Map<string, ItemHistory>([
		['I1', hist('I1', at(0), [
			{ t: 'status', at: at(1), from: 'To Do', to: 'In Progress' },
			{ t: 'status', at: at(4), from: 'In Progress', to: 'Done' }
		])],
		['I2', hist('I2', at(3), [{ t: 'status', at: at(5), from: 'To Do', to: 'In Progress' }])],
		['I3', hist('I3', at(10), [])],
		['I4', hist('I4', at(10), [
			{ t: 'status', at: at(16), from: 'To Do', to: 'In Progress' },
			{ t: 'status', at: at(18), from: 'In Progress', to: 'Done' }
		])]
	]);
	const facts = factsFor(items, history, STATUSES, NOW);
	const range = { from: '2026-11-01', to: '2026-11-30' };

	it('summary', () => {
		const s = summarize(items, facts, STATUSES, range);
		expect(s).toMatchObject({ inScope: 4, created: 4, completed: 2, openByCategory: { todo: 1, inprogress: 1, done: 2 } });
		expect(s.avgCycleDays).toBeCloseTo(2.5);
		expect(summarize(items, facts, STATUSES, { from: '2026-11-15', to: '2026-11-30' })).toMatchObject({ created: 0, completed: 1 });
	});

	it('status breakdown counts items and points', () => {
		const rows = statusBreakdown(items, STATUSES);
		expect(rows.map((r) => [r.statusId, r.count, r.points])).toEqual([['todo', 1, 2], ['prog', 1, 5], ['done', 2, 11]]);
		expect(statusBreakdown([item(9, { statusId: null })], STATUSES).at(-1)).toMatchObject({ statusId: null, count: 1 });
	});

	it('workload counts each assignee, unassigned last', () => {
		const rows = workload(items);
		expect(rows.map((r) => [r.login, r.total])).toEqual([['ana', 2], ['bo', 2], [null, 1]]);
		expect(rows[0]!.byStatus).toEqual({ done: 1, prog: 1 });
	});

	it('created vs resolved per day', () => {
		const pts = createdVsResolved(items, facts, range);
		expect(pts).toHaveLength(30);
		expect(pts.find((p) => p.day === '2026-11-11')).toEqual({ day: '2026-11-11', created: 2, resolved: 0 });
		expect(pts.find((p) => p.day === '2026-11-05')!.resolved).toBe(1);
		expect(pts.reduce((a, p) => a + p.resolved, 0)).toBe(2);
	});

	it('cumulative flow puts every existing item in its end-of-day status', () => {
		const flow = cumulativeFlow(items, facts, range);
		const day = (d: string) => flow.find((p) => p.day === d)!.counts;
		expect(day('2026-11-01')).toEqual({ todo: 1 });
		expect(day('2026-11-02')).toEqual({ prog: 1 });
		expect(day('2026-11-05')).toEqual({ done: 1, todo: 1 });
		expect(day('2026-11-06')).toEqual({ done: 1, prog: 1 });
		expect(day('2026-11-30')).toEqual({ done: 2, prog: 1, todo: 1 });
	});

	it('velocity and cycle time per sprint, future sprints left out', () => {
		const rows = sprintStats(items, facts, STATUSES, SPRINTS);
		expect(rows.map((r) => r.sprintId)).toEqual(['s1', 's2']);
		expect(rows[0]).toMatchObject({ committedCount: 2, committedPoints: 8, completedCount: 1, completedPoints: 3, to: '2026-11-14' });
		expect(rows[0]!.avgCycleDays).toBeCloseTo(3);
		expect(rows[1]).toMatchObject({ completedPoints: 8, avgCycleDays: 2 });
	});

	it('average time in status', () => {
		const rows = avgTimeInStatus(items, facts, STATUSES);
		const prog = rows.find((r) => r.statusId === 'prog')!;
		expect(prog.items).toBe(3);
		expect(rows.find((r) => r.statusId === 'todo')!.items).toBe(4);
	});

	it('items CSV has a row per item and days per status', () => {
		const csv = itemsCsv(items, facts, { statuses: STATUSES, priorities: [], sprints: SPRINTS });
		const lines = csv.trim().split('\r\n');
		expect(lines).toHaveLength(5);
		expect(lines[0]).toBe('Key,Title,Type,Status,Assignees,Reporter,Priority,Sprint,Story points,Labels,Created,Started,Resolved,Cycle time (days),Days in To Do,Days in In Progress,Days in Done');
		expect(lines[1]).toBe('APP-1,Item 1,Task,Done,ana,,,Sprint 1,3,,2026-11-01,2026-11-02,2026-11-05,3,1,3,25.5');
		expect(lines[3]!.startsWith('APP-3,Item 3,Task,To Do,,,,Sprint 2,2,,2026-11-11,,,,')).toBe(true);
	});

	it('summary CSVs', () => {
		expect(statusCsv(statusBreakdown(items, STATUSES)).split('\r\n')[3]).toBe('Done,done,2,11');
		expect(workloadCsv(workload(items), STATUSES).split('\r\n')[0]).toBe('Assignee,To Do,In Progress,Done,Total,Story points');
		expect(workloadCsv(workload(items), STATUSES).split('\r\n')[3]).toBe('Unassigned,1,0,0,1,2');
		expect(sprintCsv(sprintStats(items, facts, STATUSES, SPRINTS)).split('\r\n')[1]).toBe('Sprint 1,closed,2026-11-01,2026-11-14,2,8,1,3,3');
		expect(flowCsv(cumulativeFlow(items, facts, range), STATUSES).split('\r\n')[1]).toBe('2026-11-01,1,0,0');
	});
});

describe('csv escaping', () => {
	it('quotes commas, quotes and newlines', () => {
		expect(csvCell('a,b')).toBe('"a,b"');
		expect(csvCell('say "hi"')).toBe('"say ""hi"""');
		expect(csvCell('two\nlines')).toBe('"two\nlines"');
		expect(csvCell(null)).toBe('');
		expect(csvCell(3.5)).toBe('3.5');
		expect(csvCell(-2)).toBe('-2');
	});
	it('stops formula injection', () => {
		expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
		expect(csvCell('+1')).toBe("'+1");
		expect(csvCell('-x')).toBe("'-x");
		expect(csvCell('@cmd')).toBe("'@cmd");
		expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
		expect(toCsv([['a', '=1'], [1, null]])).toBe("a,'=1\r\n1,\r\n");
	});
	it('file names carry the key and the range', () => {
		expect(exportName('APP', 'items', { from: '2026-11-01', to: '2026-11-30' }, 'csv')).toBe('APP-items-2026-11-01-to-2026-11-30.csv');
		expect(exportName('A/B', 'x y', { from: '1', to: '2' }, 'zip')).toBe('A-B-x-y-1-to-2.zip');
	});
});
