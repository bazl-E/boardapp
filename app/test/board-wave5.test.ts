import { describe, expect, it, vi } from 'vitest';
import type { Board, BoardColumn, Item, SpaceConfig } from '@boardapp/shared';
import { defaultConfig } from '@boardapp/shared';
import { cardMenuItems, type CardMenuActions } from '../src/lib/board/cardMenu';
import { addStatusColumn, boardPatch, moveColumn, newStatusOptions, renameColumn, setColumnLimits } from '../src/lib/board/columnOps';
import { composerFields, insertTarget } from '../src/lib/board/composer';
import { progressOf, stuckOf, workloadOf } from '../src/lib/board/insights';
import { clock, isSpeakers, speakersOf, stepSpeaker, UNASSIGNED } from '../src/lib/board/standup';
import { statusTypesText, typesUsingStatus } from '../src/lib/board/statusTypes';
import { effectiveLayout, filterString, savedView, toConfigView, urlHasView, viewDiff } from '../src/lib/board/view';
import { flagLabels } from '../src/lib/item/quickActions';

vi.mock('#lib/api.js', () => ({ api: vi.fn() }));
vi.mock('#lib/toast.svelte.js', () => ({ toast: vi.fn(), toastError: vi.fn() }));
vi.mock('#lib/ui.svelte.js', () => ({ ui: { me: null }, getSpaceCtx: () => null, isTyping: () => false }));
vi.mock('../src/lib/item/transition', () => ({ membersFor: vi.fn(), prepareMove: vi.fn() }));

let n = 0;
function item(p: Partial<Item> = {}): Item {
	n++;
	return {
		id: `I_${n}`,
		projectItemId: `PVTI_${n}`,
		repo: 'R',
		repoName: 'acme/web',
		number: n,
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
		subIssues: { total: 0, completed: 0 },
		flagged: false,
		state: 'OPEN',
		stateReason: null,
		position: n * 10,
		updatedAt: '2026-12-09T00:00:00Z',
		...p
	};
}
const col = (name: string, statuses: string[]): BoardColumn => ({ name, statuses, min: null, max: null });
function board(p: Partial<Board> = {}): Board {
	const b = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' }).boards[0]!;
	return { ...b, columns: [col('To Do', ['st_todo']), col('In Progress', ['st_ip']), col('Done', ['st_done'])], ...p };
}
const statuses = [
	{ id: 'st_todo', category: 'todo' as const },
	{ id: 'st_ip', category: 'inprogress' as const },
	{ id: 'st_done', category: 'done' as const }
];

describe('board view (rows 29 to 32)', () => {
	it('fills defaults and keeps the README small: a default view is no config at all', () => {
		const b = board();
		const v = savedView(b);
		expect(v).toEqual({ columnSize: 'fixed', scroll: 'column', hide: [], filter: '', lanes: 'none', collapsed: [] });
		expect(toConfigView(v, b)).toBeUndefined();
	});
	it('reports what differs and writes only non-default fields', () => {
		const b = board();
		const cur = { ...savedView(b), columnSize: 'flex' as const, hide: ['points' as const, 'labels' as const], filter: 'a=me', lanes: 'priority', collapsed: ['Done'] };
		expect(viewDiff(cur, savedView(b))).toEqual(['columnSize', 'hide', 'filter', 'lanes', 'collapsed']);
		const cfg = toConfigView(cur, b)!;
		expect(cfg).toEqual({ columnSize: 'flex', hide: ['labels', 'points'], filter: 'a=me', lanes: 'priority', collapsed: ['Done'] });
		expect(viewDiff(savedView({ ...b, view: cfg }), cur)).toEqual([]);
	});
	it('a grouping equal to the swimlanes setting is not stored twice', () => {
		const b = board({ swimlanes: { by: 'assignee' } });
		expect(toConfigView({ ...savedView(b), lanes: 'assignee' }, b)).toBeUndefined();
	});
	it('the personal draft overrides the saved layout, junk falls back', () => {
		const b = board({ view: { columnSize: 'flex', hide: ['labels'] } });
		expect(effectiveLayout(b, null)).toEqual({ columnSize: 'flex', scroll: 'column', hide: ['labels'] });
		expect(effectiveLayout(b, { scroll: 'board', hide: ['assignee', 'due'] })).toEqual({ columnSize: 'flex', scroll: 'board', hide: ['due', 'assignee'] });
		expect(effectiveLayout(b, { columnSize: 'huge' as never })).toEqual({ columnSize: 'flex', scroll: 'column', hide: ['labels'] });
	});
	it('normalises the URL filter part and tells whether the URL already picks a view', () => {
		expect(filterString(new URLSearchParams('type=Bug&item=7&a=me'))).toBe('a=me&type=Bug');
		expect(filterString(new URLSearchParams('item=7'))).toBe('');
		expect(urlHasView(new URLSearchParams('item=7'))).toBe(false);
		expect(urlHasView(new URLSearchParams('lanes=epic'))).toBe(true);
		expect(urlHasView(new URLSearchParams('q=login'))).toBe(true);
	});
});

describe('column changes from the board (rows 15, 183, 184)', () => {
	it('renames in place, keeping names unique and the saved collapsed list in step', () => {
		const b = board({ view: { collapsed: ['Done'] } });
		const r = renameColumn(b, 'Done', '  Shipped ');
		expect(r.ok && r.board.columns.map((c) => c.name)).toEqual(['To Do', 'In Progress', 'Shipped']);
		expect(r.ok && r.board.view?.collapsed).toEqual(['Shipped']);
		expect(renameColumn(b, 'Done', 'to do')).toEqual({ ok: false, error: 'There is already a column called to do.' });
		expect(renameColumn(b, 'Done', ' ')).toEqual({ ok: false, error: 'A column needs a name.' });
		expect(renameColumn(b, 'Nope', 'X').ok).toBe(false);
	});
	it('moves left and right, not past the ends', () => {
		const r = moveColumn(board(), 'In Progress', 1);
		expect(r.ok && r.board.columns.map((c) => c.name)).toEqual(['To Do', 'Done', 'In Progress']);
		expect(moveColumn(board(), 'To Do', -1)).toEqual({ ok: false, error: 'To Do is already the first column.' });
		expect(moveColumn(board(), 'Done', 1).ok).toBe(false);
	});
	it('sets and clears limits, refusing min above max and bad numbers', () => {
		const r = setColumnLimits(board(), 'In Progress', 1, 3);
		expect(r.ok && r.board.columns[1]).toMatchObject({ min: 1, max: 3 });
		const c = setColumnLimits(board(), 'In Progress', null, null);
		expect(c.ok && c.board.columns[1]).toMatchObject({ min: null, max: null });
		expect(setColumnLimits(board(), 'In Progress', 4, 2)).toEqual({ ok: false, error: 'The minimum is above the maximum.' });
		expect(setColumnLimits(board(), 'In Progress', -1, null).ok).toBe(false);
		expect(setColumnLimits(board(), 'In Progress', 1.5, null).ok).toBe(false);
	});
	it('adds a status column at the end (the status leaves any other column)', () => {
		const b = board({ columns: [col('To Do', ['st_todo', 'st_new'])] });
		const r = addStatusColumn(b, 'Review', 'st_new');
		expect(r.ok && r.board.columns).toEqual([col('To Do', ['st_todo']), col('Review', ['st_new'])]);
		expect(addStatusColumn(b, 'to do', 'st_x').ok).toBe(false);
	});
	it('builds the status list with a new status, refusing duplicates', () => {
		const cur = [{ id: 'st_todo', name: 'To Do', category: 'todo' as const, color: 'GRAY' }];
		const r = newStatusOptions(cur, 'Review', 'inprogress');
		expect(r.ok && r.options).toEqual([...cur, { name: 'Review', category: 'inprogress', color: 'BLUE' }]);
		expect(newStatusOptions(cur, 'to do', 'todo').ok).toBe(false);
	});
	it('patches only the board it changed', () => {
		const cfg = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
		const other = { ...cfg.boards[0]!, id: 'b2' };
		const changed = { ...cfg.boards[0]!, name: 'X' };
		expect(boardPatch({ ...cfg, boards: [cfg.boards[0]!, other] }, changed).boards).toEqual([changed, other]);
	});
});

describe('status chips list the work types that use them (row 40)', () => {
	const base = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
	it('says nothing when every type shares the space workflow', () => {
		expect(statusTypesText(base, 'st_ip')).toBeNull();
	});
	it('lists the types whose workflow is free or names the status', () => {
		const cfg: SpaceConfig = {
			...base,
			workflow: {
				...base.workflow,
				mode: 'restricted',
				transitions: [{ from: 'st_todo', to: 'st_done' }],
				byType: { Bug: { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_ip' }], global: [] }, story: { mode: 'free', transitions: [], global: [] } }
			}
		};
		expect(typesUsingStatus(cfg, 'st_ip')).toEqual(['Bug', 'Story']);
		expect(statusTypesText(cfg, 'st_ip')).toBe('Bug, Story');
		expect(statusTypesText(cfg, 'st_todo')).toBe('All work types');
		expect(statusTypesText(cfg, 'st_gone')).toBe('Story');
	});
});

describe('insights (row 27)', () => {
	const zoe = { login: 'zoe', name: 'Zoe' };
	const items = [
		item({ statusId: 'st_done', points: 3, assignees: [zoe] }),
		item({ statusId: 'st_ip', points: 5, assignees: [zoe] }),
		item({ statusId: 'st_todo', points: null }),
		item({ statusId: 'st_todo', points: 2, assignees: [{ login: 'ann', name: null }] })
	];
	it('counts points when there are any, items otherwise', () => {
		expect(progressOf(items, statuses, true)).toEqual({ todo: 2, inprogress: 5, done: 3, total: 10, points: true });
		expect(progressOf(items, statuses, false)).toEqual({ todo: 2, inprogress: 1, done: 1, total: 4, points: false });
	});
	it('workload counts open work per person, Unassigned last', () => {
		expect(workloadOf(items, statuses).map((l) => `${l.user?.login ?? '-'}:${l.open}:${l.points}`)).toEqual(['ann:1:2', 'zoe:1:5', '-:1:0']);
	});
	it('stuck lists open items by days in column, longest first', () => {
		const days = new Map([
			[items[0]!.id, 30],
			[items[1]!.id, 4],
			[items[2]!.id, 0.5],
			[items[3]!.id, 9]
		]);
		expect(stuckOf(items, statuses, (i) => days.get(i.id) ?? null).map((x) => x.days)).toEqual([9, 4]);
	});
});

describe('stand-up mode (row 33)', () => {
	it('steps through everyone with a card, Unassigned last', () => {
		const a = item({ assignees: [{ login: 'zoe', name: 'Zoe' }, { login: 'ann', name: 'Ann' }] });
		const b = item({ assignees: [] });
		const sp = speakersOf([a, b, item({ assignees: [{ login: 'zoe', name: 'Zoe' }] })]);
		expect(sp.map((s) => `${s.name}:${s.count}`)).toEqual(['Ann:1', 'Zoe:2', 'Unassigned:1']);
		expect(isSpeakers(a, 'ann')).toBe(true);
		expect(isSpeakers(b, UNASSIGNED)).toBe(true);
		expect(isSpeakers(a, UNASSIGNED)).toBe(false);
	});
	it('clamps steps and formats the timer', () => {
		expect(stepSpeaker(3, 2, 1)).toBe(2);
		expect(stepSpeaker(3, 0, -1)).toBe(0);
		expect(stepSpeaker(0, 0, 1)).toBe(-1);
		expect(clock(125)).toBe('2:05');
		expect(clock(-3)).toBe('0:00');
	});
});

describe('card menu (rows 8, 10, 12, 171)', () => {
	const actions = Object.fromEntries(
		['open', 'edit', 'copyLink', 'copyKey', 'toggleAssignMe', 'rank', 'moveTo', 'link', 'parent', 'labels', 'cover', 'flag', 'removeFromSprint', 'archive', 'remove'].map((k) => [k, vi.fn()])
	) as unknown as CardMenuActions & Record<string, ReturnType<typeof vi.fn>>;
	const columns = [col('To Do', ['st_todo']), col('Doing', ['st_ip']), col('Empty', [])];
	it('lists the actions in order, with move targets for the other mapped columns', () => {
		const it = item({ sprintId: 'it_1' });
		const labels = cardMenuItems(it, { canWrite: true, me: 'zoe', columns, inSprint: true, covers: true, actions }).map((m) => m.label);
		expect(labels).toEqual([
			'Open',
			'Edit summary',
			'Copy link',
			'Copy key',
			'Assign to me',
			'Top of column',
			'Bottom of column',
			'Move to Doing',
			'Link work item',
			'Add parent',
			'Labels',
			'Cover',
			'Add flag',
			'Remove from sprint',
			'Archive',
			'Delete'
		]);
	});
	it('leaves out cover and sprint entries when they do not apply, and names the flag and parent state', () => {
		const it = item({ labels: [{ name: 'flagged', color: 'x' }], parentId: 'I_1', assignees: [{ login: 'zoe', name: null }] });
		const labels = cardMenuItems(it, { canWrite: true, me: 'zoe', columns, inSprint: true, covers: false, actions }).map((m) => m.label);
		expect(labels).toContain('Remove flag');
		expect(labels).toContain('Change parent');
		expect(labels).toContain('Unassign me');
		expect(labels).not.toContain('Cover');
		expect(labels).not.toContain('Remove from sprint');
	});
	it('readers can open and copy only; entries call their action with the item', () => {
		const it = item();
		const menu = cardMenuItems(it, { canWrite: false, me: 'zoe', columns, inSprint: false, covers: true, actions });
		expect(menu.filter((m) => !m.disabled).map((m) => m.label)).toEqual(['Open', 'Copy link', 'Copy key']);
		menu.find((m) => m.label === 'Copy key')!.onclick();
		expect(actions.copyKey).toHaveBeenCalledWith(it);
		expect(menu.find((m) => m.label === 'Delete')!.danger).toBe(true);
	});
	it('flagging keeps other labels', () => {
		expect(flagLabels(item({ labels: [{ name: 'ux', color: 'x' }] }), true)).toEqual(['ux', 'flagged']);
		expect(flagLabels(item({ labels: [{ name: 'flagged', color: 'x' }, { name: 'ux', color: 'x' }] }), false)).toEqual(['ux']);
	});
});

describe('composer (rows 4 and 5)', () => {
	it('inserts between two cards after the one above, with a position between them', () => {
		const list = [item({ position: 10 }), item({ position: 20 }), item({ position: 40 })];
		expect(insertTarget(list, 2)).toEqual({ afterItemId: list[1]!.id, position: 30 });
		expect(insertTarget(list, 1)).toEqual({ afterItemId: list[0]!.id, position: 15 });
		expect(insertTarget(list, null)).toEqual({ position: 41 });
		expect(insertTarget([], null)).toEqual({ position: 0 });
	});
	it('sends status, sprint and a valid due date', () => {
		expect(composerFields({ due: '2026-12-24' }, 'st_todo', 'it_1')).toEqual([
			{ field: 'status', value: 'st_todo' },
			{ field: 'sprint', value: 'it_1' },
			{ field: 'due', value: '2026-12-24' }
		]);
		expect(composerFields({ due: '' }, undefined, null)).toEqual([]);
	});
});
