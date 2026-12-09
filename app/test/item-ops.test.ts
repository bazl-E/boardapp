import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { ALL_PARTS, copyBody, rankTarget } from '../src/lib/item/copyItem';

const src = {
	id: 'I_1',
	repo: 'R_1',
	type: 'Story',
	title: 'Big thing',
	body: 'Details',
	priorityId: 'pr_high',
	points: 5,
	dueDate: '2026-12-31',
	sprintId: 'it_1',
	assignees: [{ login: 'ann', name: null, avatarUrl: null }],
	labels: [{ name: 'ui', color: 'ededed', description: null }],
	parentId: 'I_9',
	position: 3
} as unknown as Item & { body: string };

describe('copyBody', () => {
	it('clone copies body, type, labels, assignees, parent and every field', () => {
		const b = copyBody(src, 'Big thing (copy)', ALL_PARTS, 'req');
		expect(b).toMatchObject({ repo: 'R_1', type: 'Story', title: 'Big thing (copy)', body: 'Details', assignees: ['ann'], labels: ['ui'], parentId: 'I_9', clientRequestId: 'req' });
		expect(b.fields).toEqual([
			{ field: 'priority', value: 'pr_high' },
			{ field: 'points', value: 5 },
			{ field: 'due', value: '2026-12-31' },
			{ field: 'sprint', value: 'it_1' }
		]);
	});
	it('split copies only the chosen parts and uses the chosen sprint (or the backlog)', () => {
		const parts = { ...ALL_PARTS, body: false, assignees: false, points: false, due: false, parent: false, sprint: null };
		const b = copyBody(src, 'Part 2', parts, 'req');
		expect(b.body).toBe('');
		expect(b).not.toHaveProperty('assignees');
		expect(b).not.toHaveProperty('parentId');
		expect(b.fields).toEqual([{ field: 'priority', value: 'pr_high' }]);
		expect(copyBody(src, 'Part 2', { ...parts, sprint: 'it_2' }, 'r').fields).toContainEqual({ field: 'sprint', value: 'it_2' });
	});
});

describe('rankTarget', () => {
	const items = [
		{ id: 'a', position: 2 },
		{ id: 'b', position: 0 },
		{ id: 'c', position: 5 }
	] as Item[];
	it('top is null, bottom is the last other item', () => {
		expect(rankTarget(items, 'a', 'top')).toBeNull();
		expect(rankTarget(items, 'a', 'bottom')).toBe('c');
		expect(rankTarget(items, 'c', 'bottom')).toBe('a');
	});
});
