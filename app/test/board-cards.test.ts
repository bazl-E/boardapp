import { describe, expect, it } from 'vitest';
import type { Board, Item } from '@boardapp/shared';
import { cardColor, cardExtras } from '../src/lib/board/cards';
import { copyBoardTo } from '../src/lib/board/copy';

const it0 = {
	id: 'I_1', key: 'APP-1', title: 't', type: 'Bug', statusId: 'st_todo', priorityId: 'p_hi', sprintId: 'it_1', points: null, dueDate: null,
	assignees: [{ login: 'ann', name: null }], labels: [{ name: 'component:auth', color: 'fff' }, { name: 'ux', color: 'fff' }], milestone: 'v1',
	updatedAt: '2026-12-09T10:00:00Z', author: { login: 'zoe', name: null }
} as unknown as Item;
const space = { statuses: [{ id: 'st_todo', name: 'To Do' }], sprints: [{ id: 'it_1', title: 'Sprint 1' }], priorities: [{ id: 'p_hi', name: 'High' }, { id: 'p_lo', name: 'Low' }] } as never;

describe('card layout (44)', () => {
	it('lists extra fields in board order, skipping empty ones', () => {
		expect(cardExtras(it0, ['sprint', 'components', 'fixVersion', 'reporter', 'updated', 'status'], space).map((x) => `${x.label}=${x.value}`)).toEqual([
			'Sprint=Sprint 1', 'Components=auth', 'Fix version=v1', 'Reporter=zoe', 'Updated=2026-12-09', 'Status=To Do'
		]);
		expect(cardExtras({ ...it0, milestone: null }, ['fixVersion'], space)).toEqual([]);
	});
	it('shows custom field values by name (options and iterations by their names)', () => {
		const fields = [
			{ id: 'F_team', name: 'Team', dataType: 'SINGLE_SELECT', options: [{ id: 'o1', name: 'Core', color: 'GRAY' }] },
			{ id: 'F_cost', name: 'Cost', dataType: 'NUMBER' },
			{ id: 'F_none', name: 'Empty', dataType: 'TEXT' }
		] as never;
		const item = { ...it0, custom: { F_team: 'o1', F_cost: 3 } } as Item;
		expect(cardExtras(item, ['custom:F_team', 'custom:F_cost', 'custom:F_none', 'custom:F_gone'], space, fields).map((x) => `${x.label}=${x.value}`)).toEqual(['Team=Core', 'Cost=3']);
	});
	it('colours by type, priority, assignee or the first matching query', () => {
		expect(cardColor(it0, { colorBy: 'none' }, space)).toBeNull();
		expect(cardColor(it0, { colorBy: 'type' }, space)).toBe('#e03131');
		expect(cardColor(it0, { colorBy: 'priority' }, space)).toBe('#e03131');
		expect(cardColor(it0, { colorBy: 'assignee' }, space)).toMatch(/^#/);
		expect(cardColor(it0, { colorBy: 'query' }, space, [{ match: () => false, color: '#111111' }, { match: () => true, color: '#222222' }])).toBe('#222222');
	});
});

describe('copy board settings (49)', () => {
	it('maps columns by status name and reports missing ones', () => {
		const src = {
			id: 'b1', name: 'APP board', type: 'scrum', filter: 'type = Bug', columns: [{ name: 'Todo', statuses: ['a1', 'a2'], min: null, max: 3 }],
			swimlanes: { by: 'assignee' }, customFilters: [{ id: 'cf', name: 'Mine', query: 'assignee = currentUser()' }], card: { fields: ['sprint'], colorBy: 'type' },
			estimation: 'points', kanbanBacklog: false
		} as Board;
		const { board, unmatched } = copyBoardTo(src, [{ id: 'a1', name: 'To Do' }, { id: 'a2', name: 'Blocked' }], [{ id: 'b9', name: 'to do' }], { ...src, id: 'bx', name: 'TWO board' });
		expect(board.id).toBe('bx');
		expect(board.name).toBe('TWO board');
		expect(board.columns[0]!.statuses).toEqual(['b9']);
		expect(board.columns[0]!.max).toBe(3);
		expect(board.filter).toBe('type = Bug');
		expect(board.card.colorBy).toBe('type');
		expect(unmatched).toEqual(['Blocked']);
	});
});
