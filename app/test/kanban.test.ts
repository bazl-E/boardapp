import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { hideDoneDays, kanbanSplit, pickSprint, splitOldDone } from '../src/lib/board/kanban';
import type { Board, Sprint } from '@boardapp/shared';

let n = 0;
function item(p: Partial<Item>): Item {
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
		position: n,
		updatedAt: '2026-12-09T00:00:00Z',
		...p
	};
}


const cols = [
	{ name: 'Backlog', statuses: ['st_todo'], min: null, max: null },
	{ name: 'Selected', statuses: ['st_sel'], min: null, max: null },
	{ name: 'Done', statuses: ['st_done'], min: null, max: null }
];
const board = (p: Partial<Board>) => ({ type: 'kanban' as const, kanbanBacklog: true, columns: cols, hideDoneAfterDays: undefined, ...p });

describe('kanban backlog (15)', () => {
	it('moves the first column to the backlog when on', () => {
		const s = kanbanSplit(board({}));
		expect(s.on).toBe(true);
		expect(s.backlog?.name).toBe('Backlog');
		expect(s.selected?.name).toBe('Selected');
		expect(s.boardColumns.map((c) => c.name)).toEqual(['Selected', 'Done']);
	});
	it('is off for scrum boards, when the toggle is off, or with one column', () => {
		expect(kanbanSplit(board({ type: 'scrum' })).on).toBe(false);
		expect(kanbanSplit(board({ kanbanBacklog: false })).boardColumns).toHaveLength(3);
		expect(kanbanSplit(board({ columns: cols.slice(0, 1) })).on).toBe(false);
	});
});

describe('hide old done (16)', () => {
	const statuses = [{ id: 'st_todo', category: 'todo' as const }, { id: 'st_done', category: 'done' as const }];
	const now = Date.parse('2026-12-09T00:00:00Z');
	it('defaults to 14 days on kanban, never on scrum', () => {
		expect(hideDoneDays(board({}))).toBe(14);
		expect(hideDoneDays(board({ hideDoneAfterDays: 3 }))).toBe(3);
		expect(hideDoneDays(board({ type: 'scrum' }))).toBe(0);
	});
	it('hides done items closed before the cutoff only', () => {
		const old = item({ statusId: 'st_done', closedAt: '2026-11-01T00:00:00Z' });
		const fresh = item({ statusId: 'st_done', closedAt: '2026-12-05T00:00:00Z' });
		const unknown = item({ statusId: 'st_done' });
		const open = item({ statusId: 'st_todo', closedAt: '2026-11-01T00:00:00Z' });
		const r = splitOldDone([old, fresh, unknown, open], statuses, 14, now);
		expect(r.hidden).toEqual([old]);
		expect(r.shown).toEqual([fresh, unknown, open]);
		expect(splitOldDone([old], statuses, 0, now).hidden).toEqual([]);
	});
});

describe('parallel sprints (58)', () => {
	const sp = (id: string, state: Sprint['state']): Sprint => ({ id, title: id, startDate: '2026-12-01', duration: 14, state, goal: null, completedAt: null });
	const list = [sp('a', 'active'), sp('b', 'active'), sp('c', 'future')];
	it('offers every active sprint only when parallel, picks from the URL', () => {
		expect(pickSprint(list, false, 'b')).toEqual({ active: [list[0]], current: list[0] });
		const r = pickSprint(list, true, 'b');
		expect(r.active.map((s) => s.id)).toEqual(['a', 'b']);
		expect(r.current?.id).toBe('b');
		expect(pickSprint(list, true, 'zzz').current?.id).toBe('a');
		expect(pickSprint([], true, null).current).toBeNull();
	});
});
