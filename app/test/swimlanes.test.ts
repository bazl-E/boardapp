import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { groupLanes, laneModeFor, laneModes, NO_LANE } from '../src/lib/board/swimlanes';
import { compileMiniQuery } from '../src/lib/board';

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

const zoe = { login: 'zoe', name: 'Zoe Park' };
const ann = { login: 'ann', name: null };

describe('swimlanes', () => {
	it('assignee lanes sort by display name with Unassigned last', () => {
		const items = [item({ assignees: [zoe] }), item({}), item({ assignees: [ann] }), item({ assignees: [zoe] })];
		const lanes = groupLanes(items, 'assignee');
		expect(lanes.map((l) => l.name)).toEqual(['ann', 'Zoe Park', 'Unassigned']);
		expect(lanes[1]!.items).toHaveLength(2);
		expect(lanes.at(-1)!.id).toBe(NO_LANE);
	});

	it('no Unassigned lane when everyone has work', () => {
		expect(groupLanes([item({ assignees: [ann] })], 'assignee').map((l) => l.name)).toEqual(['ann']);
	});

	it('epic lanes follow the epics rank, No epic last, non-epic parents count as no epic', () => {
		const e2 = item({ type: 'Epic', title: 'Second', position: 50 });
		const e1 = item({ type: 'Epic', title: 'First', position: 10 });
		const story = item({ type: 'Story' });
		const items = [item({ parentId: e2.id }), item({ parentId: e1.id }), item({}), item({ parentId: story.id, type: 'Subtask' })];
		const lanes = groupLanes(items, 'epic', { allItems: [e1, e2, story, ...items] });
		expect(lanes.map((l) => l.name)).toEqual(['First', 'Second', 'No epic']);
		expect(lanes[0]!.epicKey).toBe(e1.key);
		expect(lanes[2]!.items).toHaveLength(2);
	});

	it('query lanes: first match wins, then Everything else; configured lanes stay even when empty', () => {
		const space = { statuses: [], priorities: [{ id: 'p1', name: 'High', color: 'RED' }] };
		const bug = item({ type: 'Bug', priorityId: 'p1' });
		const plain = item({});
		const hi = item({ priorityId: 'p1' });
		const queries = [
			{ name: 'Urgent', match: compileMiniQuery('priority = High', space) },
			{ name: 'Bugs', match: compileMiniQuery('type = Bug', space) },
			{ name: 'Empty', match: compileMiniQuery('type = Epic', space) }
		];
		const lanes = groupLanes([bug, plain, hi], 'query', { queries });
		expect(lanes.map((l) => [l.name, l.items.map((i) => i.id)])).toEqual([
			['Urgent', [bug.id, hi.id]],
			['Bugs', []],
			['Empty', []],
			['Everything else', [plain.id]]
		]);
	});

	it('none keeps a single lane with every item in order', () => {
		const items = [item({}), item({})];
		expect(groupLanes(items, 'none')).toEqual([{ id: 'all', name: 'All', items }]);
	});

	it('the URL overrides the config; unknown values and unsupported modes fall back', () => {
		const board = { swimlanes: { by: 'epic' as const } };
		expect(laneModes(board)).toEqual(['none', 'assignee', 'epic', 'story']);
		expect(laneModeFor(board, null)).toBe('epic');
		expect(laneModeFor(board, 'assignee')).toBe('assignee');
		expect(laneModeFor(board, 'query')).toBe('epic'); // no queries configured
		expect(laneModeFor({ swimlanes: { by: 'priority' } }, null)).toBe('none');
		expect(laneModes({ swimlanes: { by: 'query', queries: [{ name: 'a', query: 'type = Bug' }] } })).toContain('query');
	});
});
