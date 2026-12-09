import { describe, expect, it } from 'vitest';
import type { Item, SpaceDetail } from '../src/domain';
import { runQuery, type HistoryEvent } from '../src/query';

const NOW = new Date('2026-12-09T12:00:00Z');
const space = {
	id: 'sp',
	key: 'APP',
	statuses: [
		{ id: 's1', name: 'To Do', color: 'GRAY', category: 'todo' },
		{ id: 's2', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
		{ id: 's3', name: 'Done', color: 'GREEN', category: 'done' }
	],
	priorities: [],
	sprints: []
} as unknown as SpaceDetail;

const mk = (id: string, p: Partial<Item>): Item =>
	({ id, key: `APP-${id}`, title: id, type: 'Task', statusId: 's1', assignees: [], labels: [], state: 'OPEN', position: 0, updatedAt: '2026-12-01T00:00:00Z', ...p }) as Item;

const a = mk('1', { statusId: 's3' });
const b = mk('2', { statusId: 's1', assignees: [{ login: 'riya', name: null, avatarUrl: null }] as Item['assignees'] });
const events: Record<string, HistoryEvent[]> = {
	'1': [
		{ field: 'status', from: 'To Do', to: 'In Progress', by: 'alex', at: '2026-12-02T10:00:00Z' },
		{ field: 'status', from: 'In Progress', to: 'Done', by: 'riya', at: '2026-12-05T10:00:00Z' }
	],
	'2': [{ field: 'assignee', from: null, to: 'riya', by: 'alex', at: '2026-12-03T10:00:00Z' }]
};
const ctx = { space, now: NOW, me: 'alex', history: (id: string) => events[id] ?? [] };
const keys = (q: string) => runQuery([a, b], q, ctx).map((i) => i.id);

describe('WAS and CHANGED', () => {
	it('WAS matches past and current values', () => {
		expect(keys('status WAS "In Progress"')).toEqual(['1']);
		expect(keys('status WAS "To Do"')).toEqual(['1', '2']);
		expect(keys('status WAS NOT IN (Done, "In Progress")')).toEqual(['2']);
	});
	it('CHANGED with FROM, TO, BY and dates', () => {
		expect(keys('status CHANGED')).toEqual(['1']);
		expect(keys('status CHANGED FROM "In Progress" TO Done')).toEqual(['1']);
		expect(keys('status CHANGED BY currentUser()')).toEqual(['1']);
		expect(keys('status CHANGED TO Done BY alex')).toEqual([]);
		expect(keys('status CHANGED AFTER 2026-12-04')).toEqual(['1']);
		expect(keys('status CHANGED BEFORE 2026-12-01')).toEqual([]);
		expect(keys('assignee CHANGED TO riya')).toEqual(['2']);
	});
	it('linked, parentEpic and votes', () => {
		const epic = mk('10', { type: 'Epic', title: 'Login epic' });
		const story = mk('11', { type: 'Story', parentId: '10' });
		const sub = mk('12', { type: 'Sub-task', parentId: '11' });
		const all = [epic, story, sub];
		const c = { space, now: NOW, itemsById: new Map(all.map((i) => [i.id, i])), links: (id: string) => (id === '11' ? ['APP-1'] : []), votes: (id: string) => (id === '12' ? 3 : 0) };
		expect(runQuery(all, 'parentEpic = APP-10', c).map((i) => i.id)).toEqual(['11', '12']);
		expect(runQuery(all, 'parentEpic = "Login epic"', c).map((i) => i.id)).toEqual(['11', '12']);
		expect(runQuery(all, 'linked = APP-1', c).map((i) => i.id)).toEqual(['11']);
		expect(runQuery(all, 'votes >= 2', c).map((i) => i.id)).toEqual(['12']);
		expect(runQuery(all, 'ORDER BY votes DESC', c)[0]!.id).toBe('12');
	});
	it('without history (boards) it explains where it works', () => {
		expect(() => runQuery([a], 'status WAS Done', { space })).toThrow(/search/);
	});
});
