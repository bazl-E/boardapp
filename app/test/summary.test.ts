import type { Item, StatusOption } from '@boardapp/shared';
import type { ItemHistory } from '@boardapp/shared/reports/history';
import { describe, expect, it } from 'vitest';
import { activityText, arcPath, categorySlices, DAY, donutArcs, epicProgress, percent, prioritySlices, recentActivity, summaryTiles, typeSlices } from '../src/lib/reports/summary';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const statuses: StatusOption[] = [
	{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ id: 'done', name: 'Done', color: 'GREEN', category: 'done' }
];
let n = 0;
const item = (o: Partial<Item>): Item => ({
	id: `I_${++n}`,
	projectItemId: `P_${n}`,
	repo: 'R',
	repoName: 'acme/app',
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
	updatedAt: ago(30),
	createdAt: ago(30),
	closedAt: null,
	...o
});

describe('summary tiles', () => {
	it('counts the last 7 days and due soon', () => {
		const items = [
			item({ statusId: 'done', state: 'CLOSED', closedAt: ago(2), updatedAt: ago(2) }),
			item({ statusId: 'done', state: 'CLOSED', closedAt: ago(9) }),
			item({ createdAt: ago(1), updatedAt: ago(1) }),
			item({ dueDate: '2026-12-12' }),
			item({ dueDate: '2026-12-01' }),
			item({ dueDate: '2026-12-30' }),
			item({ statusId: 'done', dueDate: '2026-12-11' })
		];
		expect(summaryTiles(items, statuses, NOW)).toEqual({ completed: 1, updated: 2, created: 1, dueSoon: 2 });
	});
});

describe('breakdowns', () => {
	const items = [
		item({ statusId: 'todo', priorityId: 'p1', type: 'Bug' }),
		item({ statusId: 'prog', type: 'Bug' }),
		item({ statusId: 'done', priorityId: 'p1', type: 'Story' }),
		item({ statusId: null, type: null })
	];
	it('per status category, with No status only when used', () => {
		expect(categorySlices(items, statuses).map((s) => [s.key, s.count])).toEqual([
			['todo', 1],
			['inprogress', 1],
			['done', 1],
			['none', 1]
		]);
		expect(categorySlices(items.slice(0, 3), statuses).map((s) => s.key)).toEqual(['todo', 'inprogress', 'done']);
	});
	it('per priority in the space order', () => {
		const prios = [
			{ id: 'p0', name: 'Highest', color: 'RED' },
			{ id: 'p1', name: 'High', color: 'ORANGE' }
		];
		expect(prioritySlices(items, prios).map((s) => [s.name, s.count])).toEqual([
			['Highest', 0],
			['High', 2],
			['No priority', 2]
		]);
	});
	it('per work type, most first, No type last', () => {
		expect(typeSlices(items).map((s) => [s.name, s.count])).toEqual([
			['Bug', 2],
			['Story', 1],
			['No type', 1]
		]);
	});
	it('percent', () => {
		expect(percent(1, 3)).toBe('33%');
		expect(percent(0, 0)).toBe('0%');
	});
});

describe('donut', () => {
	it('splits the circle by share and skips empty slices', () => {
		const arcs = donutArcs([
			{ key: 'a', name: 'A', count: 1 },
			{ key: 'b', name: 'B', count: 0 },
			{ key: 'c', name: 'C', count: 3 }
		]);
		expect(arcs.map((a) => a.key)).toEqual(['a', 'c']);
		expect(arcs[0]!.a1).toBeCloseTo(Math.PI / 2);
		expect(arcs[1]!.a1).toBeCloseTo(Math.PI * 2);
		expect(donutArcs([{ key: 'a', name: 'A', count: 0 }])).toEqual([]);
	});
	it('draws a segment, and a full ring as two halves', () => {
		expect(arcPath(100, 100, 90, 58, 0, Math.PI / 2)).toBe('M100.00,10.00 A90,90 0 0 1 190.00,100.00 L158.00,100.00 A58,58 0 0 0 100.00,42.00 Z');
		expect(arcPath(100, 100, 90, 58, 0, Math.PI * 2).match(/M/g)).toHaveLength(2);
	});
});

describe('epic progress', () => {
	it('counts loaded children, else the sub-issue summary', () => {
		const e1 = item({ type: 'Epic', title: 'Checkout' });
		const e2 = item({ type: 'Epic', title: 'Search', subIssues: { total: 4, completed: 3 } });
		const e3 = item({ type: 'Epic', title: 'Empty' });
		const kids = [item({ parentId: e1.id, statusId: 'done' }), item({ parentId: e1.id }), item({ parentId: e1.id, state: 'CLOSED' })];
		const rows = epicProgress([e1, e2, e3, ...kids], statuses, (t) => t === 'Epic');
		expect(rows.map((r) => [r.title, r.done, r.total])).toEqual([
			['Checkout', 2, 3],
			['Search', 3, 4],
			['Empty', 0, 0]
		]);
	});
});

describe('recent activity', () => {
	const h: ItemHistory[] = [
		{
			id: 'I_1',
			createdAt: ago(10),
			closedAt: null,
			truncated: false,
			events: [
				{ t: 'status', at: ago(3), from: 'To Do', to: 'In Progress' },
				{ t: 'assigned', at: ago(2), login: 'sam' }
			]
		},
		{ id: 'I_2', createdAt: ago(1), closedAt: ago(0.5), truncated: false, events: [{ t: 'closed', at: ago(0.5) }] }
	];
	it('lists the newest events first, within the window and the limit', () => {
		const all = recentActivity(h);
		expect(all.map((a) => a.kind)).toEqual(['closed', 'created', 'assigned', 'status', 'created']);
		expect(recentActivity(h, 2).map((a) => a.kind)).toEqual(['closed', 'created']);
		expect(recentActivity(h, 20, NOW - 5 * DAY)).toHaveLength(4);
	});
	it('words each event', () => {
		expect(activityText({ at: '', itemId: '', kind: 'status', from: 'To Do', to: 'Done' })).toBe('moved from To Do to Done');
		expect(activityText({ at: '', itemId: '', kind: 'status', from: null, to: null })).toBe('moved to no status');
		expect(activityText({ at: '', itemId: '', kind: 'assigned', login: 'sam' })).toBe('was assigned to sam');
		expect(activityText({ at: '', itemId: '', kind: 'unassigned', login: 'sam' })).toBe('was unassigned from sam');
		expect(activityText({ at: '', itemId: '', kind: 'created' })).toBe('was created');
		expect(activityText({ at: '', itemId: '', kind: 'reopened' })).toBe('was reopened');
	});
});
