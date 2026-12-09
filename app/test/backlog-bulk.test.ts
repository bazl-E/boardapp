import { describe, expect, it } from 'vitest';
import type { Item } from '@boardapp/shared';
import { isFieldLabel } from '@boardapp/shared';
import { planBulkEdit, planOps, sendToOps, toCsv, workload } from '../src/lib/backlog/bulk';

const mk = (n: number, p: Partial<Item> = {}): Item =>
	({ id: `I_${n}`, key: `APP-${n}`, title: `Item ${n}`, position: n, labels: [], assignees: [], points: null, ...p }) as Item;

describe('backlog bulk helpers', () => {
	const items = [mk(1), mk(2), mk(3), mk(4)];

	it('send to top keeps the selection order and goes first', () => {
		expect(sendToOps(items, new Set(['I_3', 'I_2']), 'top')).toEqual([
			{ op: 'rank', itemId: 'I_2', afterItemId: null },
			{ op: 'rank', itemId: 'I_3', afterItemId: 'I_2' }
		]);
	});

	it('send to bottom goes after the last unselected item', () => {
		expect(sendToOps(items, new Set(['I_1', 'I_3']), 'bottom')).toEqual([
			{ op: 'rank', itemId: 'I_1', afterItemId: 'I_4' },
			{ op: 'rank', itemId: 'I_3', afterItemId: 'I_1' }
		]);
	});

	const lab = (...n: string[]) => n.map((name) => ({ name, color: '000000' }));
	const a = mk(1, { labels: lab('ux', 'component:auth') });
	const b = mk(2, { labels: lab('backend') });

	it('bulk edit modes: add, find and remove, replace all, remove all', () => {
		expect(planBulkEdit([a, b], 'labels', 'add', ['ux']).map((c) => [c.item.key, c.add])).toEqual([['APP-2', ['ux']]]);
		expect(planBulkEdit([a, b], 'labels', 'remove', ['ux']).map((c) => [c.item.key, c.remove])).toEqual([['APP-1', ['ux']]]);
		const rep = planBulkEdit([a, b], 'labels', 'replace', ['qa'], isFieldLabel);
		expect(rep.map((c) => [c.item.key, c.after])).toEqual([
			['APP-1', ['component:auth', 'qa']],
			['APP-2', ['qa']]
		]);
		// Remove all keeps field labels (components live there).
		expect(planBulkEdit([a, b], 'labels', 'clear', [], isFieldLabel).map((c) => c.after)).toEqual([['component:auth'], []]);
		expect(planOps(rep, 'labels')).toEqual([
			{ op: 'labels', itemId: 'I_1', add: ['qa'], remove: ['ux'] },
			{ op: 'labels', itemId: 'I_2', add: ['qa'], remove: ['backend'] }
		]);
	});

	it('workload per assignee, points or counts, unassigned last', () => {
		const u = { login: 'riya', name: 'Riya' };
		const list = [mk(1, { assignees: [u], points: 3 }), mk(2, { points: 5 }), mk(3, { assignees: [u], points: 2 })];
		expect(workload(list, false).map((w) => [w.user?.login ?? null, w.value])).toEqual([
			['riya', 5],
			[null, 5]
		]);
		expect(workload(list, true).map((w) => w.value)).toEqual([2, 1]);
	});

	it('CSV quotes commas, quotes and new lines', () => {
		expect(toCsv([['Key', 'Summary'], ['APP-1', 'Say "hi", then\nleave']])).toBe('Key,Summary\r\nAPP-1,"Say ""hi"", then\nleave"\r\n');
	});
});
