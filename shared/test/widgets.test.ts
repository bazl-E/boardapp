import { describe, expect, it } from 'vitest';
import type { DashboardWidget, Item, SpaceDetail } from '../src/domain';
import { Dashboard, SpaceConfig } from '../src/domain';
import { defaultConfig } from '../src/config';
import { moveWidget, newWidget, slug, twoD, widgetFilters, widgetTitle, widgetView, WIDGET_KINDS, LIST_LIMIT } from '../src/reports/widgets';

const D = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const at = (daysAgo: number) => new Date(NOW - daysAgo * D).toISOString();

function item(n: number, p: Partial<Item> = {}): Item {
	return {
		id: `I${n}`, projectItemId: `P${n}`, repo: 'R', repoName: 'o/r', number: n, key: `APP-${n}`, title: `Item ${n}`, type: 'Task',
		statusId: 'todo', priorityId: null, sprintId: 's1', points: 2, dueDate: null, assignees: [], labels: [], milestone: null, parentId: null,
		subIssues: { total: 0, completed: 0 }, flagged: false, state: 'OPEN', stateReason: null, position: n, updatedAt: at(1), createdAt: at(20), ...p
	};
}
const u = (login: string) => ({ login, name: null, avatarUrl: null });

const space = {
	id: 'sp', projectId: 'P', ownerLogin: 'o', ownerType: 'User', projectNumber: 1, key: 'APP', name: 'App', syncMode: 'poll', viewerPermission: 'admin', repos: [],
	config: defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'o/r', type: 'scrum' }),
	statuses: [
		{ id: 'todo', name: 'To Do', color: 'GRAY', category: 'todo' },
		{ id: 'prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
		{ id: 'done', name: 'Done', color: 'GREEN', category: 'done' }
	],
	priorities: [{ id: 'hi', name: 'High', color: 'RED' }, { id: 'lo', name: 'Low', color: 'GRAY' }],
	sprints: [{ id: 's1', title: 'Sprint 1', startDate: '2026-12-01', duration: 14, state: 'active', goal: null, completedAt: null }]
} as SpaceDetail;

const items = [
	item(1, { assignees: [u('ana')], statusId: 'prog', priorityId: 'hi' }),
	item(2, { assignees: [u('ana'), u('bo')], statusId: 'done', state: 'CLOSED', closedAt: at(2) }),
	item(3, { statusId: 'todo', labels: [{ name: 'ui', color: 'fff' }], type: 'Bug' }),
	item(4, { assignees: [u('bo')], statusId: 'todo', priorityId: 'lo', sprintId: null })
];
const input = { items, history: new Map(), space, me: 'ana', now: NOW };
const w = (p: Partial<DashboardWidget> & Pick<DashboardWidget, 'kind'>): DashboardWidget => ({ id: 'w', w: 1, ...p });

describe('two-dimensional table', () => {
	it('counts assignee by status, an item with two people counting for each, unassigned last', () => {
		const t = twoD(items, 'assignee', 'status', space);
		expect(t.rows.map((r) => r.label)).toEqual(['ana', 'bo', 'Unassigned']);
		expect(t.cols.map((c) => c.label)).toEqual(['To Do', 'In Progress', 'Done']);
		expect(t.counts.ana).toEqual({ prog: 1, done: 1 });
		expect(t.counts.bo).toEqual({ done: 1, todo: 1 });
		expect(t.rowTotals).toEqual({ ana: 2, bo: 2, '@none': 1 });
		expect(t.colTotals).toEqual({ todo: 2, prog: 1, done: 1 });
		expect(t.total).toBe(4);
	});
	it('names priorities and sprints and puts "none" last', () => {
		const t = twoD(items, 'priority', 'sprint', space);
		expect(t.rows.map((r) => r.label)).toEqual(['High', 'Low', 'No priority']);
		expect(t.cols.map((c) => c.label)).toEqual(['Sprint 1', 'No sprint']);
	});
});

describe('widget views', () => {
	it('every kind renders without throwing and has a title and table columns', () => {
		for (const k of WIDGET_KINDS) {
			const v = widgetView(newWidget(k.kind, 'x'), input);
			expect(v.title.length).toBeGreaterThan(0);
			expect(v.columns.length).toBeGreaterThan(0);
		}
	});
	it('applies the widget filters', () => {
		const v = widgetView(w({ kind: 'tile', tile: 'scope', filters: { assignee: { op: '=', values: ['@me'] } } }), input);
		expect(v.chart).toEqual({ type: 'tile', value: '2', detail: undefined });
		const not = widgetView(w({ kind: 'tile', tile: 'scope', filters: { assignee: { op: '!=', values: ['@me'] } } }), input);
		expect(not.chart).toMatchObject({ value: '2' });
		// Unknown keys and empty clauses are ignored.
		expect(widgetFilters({ filters: { bogus: { op: '=', values: ['x'] }, label: { op: '=', values: [] } } })).toEqual({});
	});
	it('two-d rows end with a totals row', () => {
		const v = widgetView(w({ kind: 'two-d', x: 'type', y: 'status' }), input);
		expect(v.columns).toEqual(['Work type', 'To Do', 'In Progress', 'Done', 'Total']);
		expect(v.rows).toEqual([
			['Bug', 1, 0, 0, 1],
			['Task', 1, 1, 1, 3],
			['Total', 2, 1, 1, 4]
		]);
		expect(widgetTitle(w({ kind: 'two-d', x: 'type', y: 'status' }))).toBe('Work type by status');
	});
	it('filter results run the query, list up to the limit and report errors', () => {
		const v = widgetView(w({ kind: 'filter-results', query: 'status = "To Do"', filterName: 'Open work' }), input);
		expect(v.title).toBe('Open work');
		expect(v.rows.map((r) => r[0])).toEqual(['APP-3', 'APP-4']);
		expect(v.chart).toMatchObject({ type: 'list', more: 0 });
		const bad = widgetView(w({ kind: 'filter-results', query: 'status = = x' }), input);
		expect(bad.chart.type).toBe('error');
		expect(widgetView(w({ kind: 'filter-results' }), input).chart).toMatchObject({ type: 'error', message: 'Pick a saved filter or type a query.' });
		const many = Array.from({ length: LIST_LIMIT + 5 }, (_, i) => item(100 + i));
		expect(widgetView(w({ kind: 'filter-results', query: 'type = Task' }), { ...input, items: many }).chart).toMatchObject({ more: 5 });
	});
	it('the burndown widget uses the active sprint and ignores its sprint filter', () => {
		const v = widgetView(w({ kind: 'burndown', filters: { sprint: { op: '=', values: ['nope'] } } }), input);
		expect(v.title).toBe('Burndown: Sprint 1');
		expect(v.chart.type).toBe('burndown');
		expect(v.rows).toHaveLength(14);
	});
});

describe('dashboard helpers and schema', () => {
	it('moves widgets and keeps the list when the move is out of range', () => {
		expect(moveWidget(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
		expect(moveWidget(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
		const same = ['a'];
		expect(moveWidget(same, 0, -1)).toBe(same);
	});
	it('slugs file names', () => {
		expect(slug('Team health: Q4!')).toBe('team-health-q4');
		expect(slug('???')).toBe('widget');
	});
	it('the config accepts dashboards and working days and refuses bad widgets', () => {
		const cfg = { ...space.config, workingDays: { weekdays: [1, 2, 3, 4, 5], nonWorking: ['2026-12-25'] }, dashboards: [{ id: 'd1', name: 'Team', widgets: [newWidget('two-d', 'w1')] }] };
		expect(SpaceConfig.parse(cfg).dashboards?.[0]?.widgets[0]?.kind).toBe('two-d');
		expect(Dashboard.safeParse({ id: 'd', name: 'x', widgets: [{ id: 'w', kind: 'pie', w: 1 }] }).success).toBe(false);
		expect(Dashboard.safeParse({ id: 'd', name: 'x', widgets: [{ id: 'w', kind: 'tile', w: 4 }] }).success).toBe(false);
		expect(SpaceConfig.safeParse({ ...cfg, workingDays: { weekdays: [7], nonWorking: [] } }).success).toBe(false);
	});
});
