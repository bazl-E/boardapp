import { describe, expect, it } from 'vitest';
import type { Sprint } from '@boardapp/shared';
import { completedSprints, moveFuture, scopeChangeWarning, sortOpenSprints } from '../src/lib/sprint/order';
import { sprintMetaPatch } from '../src/lib/mock/sprint-meta';

const sp = (id: string, state: Sprint['state'], startDate: string, completedAt: string | null = null): Sprint => ({ id, title: id, startDate, duration: 14, state, goal: null, completedAt });
const list = [sp('f2', 'future', '2027-01-01'), sp('a', 'active', '2026-12-01'), sp('f1', 'future', '2026-12-15'), sp('c1', 'closed', '2026-11-01', '2026-11-14T00:00:00Z'), sp('c2', 'closed', '2026-11-15', '2026-11-30T00:00:00Z')];

describe('sprint order (56)', () => {
	it('active first, then future by saved order, then start date', () => {
		expect(sortOpenSprints(list, {}).map((s) => s.id)).toEqual(['a', 'f1', 'f2']);
		const meta = { f2: { state: 'future' as const, goal: null, completedAt: null, order: 0 } };
		expect(sortOpenSprints(list, meta).map((s) => s.id)).toEqual(['a', 'f2', 'f1']);
	});
	it('moves a future sprint and returns only changed orders', () => {
		const sorted = sortOpenSprints(list, {});
		expect(moveFuture(sorted, 'f2', -1, {})).toEqual([{ id: 'f2', order: 0 }, { id: 'f1', order: 1 }]);
		expect(moveFuture(sorted, 'f1', -1, {})).toEqual([]);
		expect(moveFuture(sorted, 'f2', 1, {})).toEqual([]);
		expect(moveFuture(sorted, 'f2', -1, { f2: { state: 'future', goal: null, completedAt: null, order: 0 } })).toEqual([{ id: 'f1', order: 1 }]);
	});
	it('lists completed sprints newest first, without hidden ones', () => {
		expect(completedSprints(list, {}).map((s) => s.id)).toEqual(['c2', 'c1']);
		expect(completedSprints(list, { c2: { state: 'closed', goal: null, completedAt: null, hidden: true } }).map((s) => s.id)).toEqual(['c1']);
	});
});

describe('scope change warning (57)', () => {
	const items = [
		{ id: 'i1', key: 'APP-1', sprintId: null, points: 3 },
		{ id: 'i2', key: 'APP-2', sprintId: 'a', points: 5 },
		{ id: 'i3', key: 'APP-3', sprintId: 'f1', points: null }
	];
	it('warns only for new work joining an active sprint', () => {
		expect(scopeChangeWarning(list, items, ['i1'], 'a')).toBe('Scope change: APP-1 (3 pts) added to a, which has already started.');
		expect(scopeChangeWarning(list, items, ['i1', 'i2', 'i3'], 'a')).toBe('Scope change: 2 items (3 pts) added to a, which has already started.');
		expect(scopeChangeWarning(list, items, ['i2'], 'a')).toBeNull();
		expect(scopeChangeWarning(list, items, ['i1'], 'f1')).toBeNull();
		expect(scopeChangeWarning(list, items, ['i1'], null)).toBeNull();
	});
});

describe('mock sprint meta (56)', () => {
	const state = (parallel = false) => ({
		sprints: list.map((s) => ({ ...s })),
		config: { sprints: {} as Record<string, { state: Sprint['state']; goal: string | null; completedAt: string | null; order?: number; hidden?: boolean }>, boards: [{ parallelSprints: parallel }] }
	});
	it('reopen needs a completed sprint and no other active one unless parallel', () => {
		const s = state();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(sprintMetaPatch(s as any, s.sprints[3]!, { state: 'active' })).toMatch(/is active/);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(sprintMetaPatch(s as any, s.sprints[0]!, { state: 'active' })).toMatch(/Only a completed/);
		const p = state(true);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(sprintMetaPatch(p as any, p.sprints[3]!, { state: 'active' })).toBeNull();
		expect(p.sprints[3]!.state).toBe('active');
		expect(p.sprints[3]!.completedAt).toBeNull();
	});
	it('hides only completed sprints and stores the order', () => {
		const s = state();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(sprintMetaPatch(s as any, s.sprints[0]!, { hidden: true })).toMatch(/Only a completed/);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		expect(sprintMetaPatch(s as any, s.sprints[3]!, { hidden: true, order: 2 })).toBeNull();
		expect(s.config.sprints.c1).toMatchObject({ hidden: true, order: 2 });
	});
});
