import { describe, expect, it } from 'vitest';
import { ApiRequestError, type SpaceDetail, type Sprint } from '@boardapp/shared';
import { afterSprintChange, sprintAction, withSprint } from '../src/lib/sprint/refresh';
import { qk } from '../src/lib/queries';

const sid = 'sp_1';
const s1: Sprint = { id: '6b08903f', title: 'Sprint 1', startDate: '2026-12-09', duration: 1, state: 'closed', goal: null, completedAt: '2026-12-09T08:07:52Z' };
const s2: Sprint = { id: '3ba2c59b', title: 'Sprint 2', startDate: '2026-12-23', duration: 14, state: 'future', goal: null, completedAt: null };

function fakeQc(space: Partial<SpaceDetail>) {
	const data = new Map<string, unknown>([[JSON.stringify(qk.space(sid)), space]]);
	const invalidated: string[] = [];
	return {
		invalidated,
		space: () => data.get(JSON.stringify(qk.space(sid))) as SpaceDetail,
		setQueryData<T>(k: readonly unknown[], u: (o: T | undefined) => T | undefined) {
			data.set(JSON.stringify(k), u(data.get(JSON.stringify(k)) as T | undefined));
		},
		async invalidateQueries({ queryKey }: { queryKey: readonly unknown[] }) {
			invalidated.push(JSON.stringify(queryKey));
		}
	};
}

describe('sprint dialogs: refresh and inline errors', () => {
	it('a created sprint shows at once in the cached space, then the space and items refetch', async () => {
		const qc = fakeQc({ sprints: [s1] });
		const s3: Sprint = { ...s2, id: 'new1', title: 'Sprint 3', startDate: '2027-01-06' };
		await afterSprintChange(qc, sid, { sprint: s3 });
		expect(qc.space().sprints.map((s) => s.id)).toEqual([s1.id, 'new1']);
		expect(qc.invalidated).toEqual([JSON.stringify(qk.space(sid)), JSON.stringify(qk.items(sid))]);
	});

	it('a started sprint replaces the cached one (same id) and a deleted one is removed', async () => {
		const qc = fakeQc({ sprints: [s1, s2] });
		const r = await sprintAction(qc, sid, async () => ({ ...s2, state: 'active', startDate: '2026-12-10', duration: 13 }));
		expect(r.ok).toBe(true);
		expect(qc.space().sprints.find((s) => s.id === s2.id)).toMatchObject({ state: 'active', startDate: '2026-12-10' });
		expect(qc.space().sprints).toHaveLength(2);
		await afterSprintChange(qc, sid, { removedId: s2.id });
		expect(qc.space().sprints.map((s) => s.id)).toEqual([s1.id]);
		expect(qc.invalidated.filter((k) => k === JSON.stringify(qk.space(sid)))).toHaveLength(2);
	});

	it('a refused start hands the server error back (the dialog shows it and stays open), cache untouched', async () => {
		const qc = fakeQc({ sprints: [s1, s2] });
		const msg = 'Earlier sprints already cover 2026-12-09 to 2026-12-22; pick an end date after 2026-12-22';
		const r = await sprintAction(qc, sid, async () => {
			throw new ApiRequestError(409, 'duplicate_start', msg);
		});
		expect(r.ok).toBe(false);
		expect(!r.ok && (r.error as ApiRequestError).message).toBe(msg);
		expect(qc.space().sprints).toEqual([s1, s2]);
		expect(qc.invalidated).toEqual([]);
	});

	it('withSprint keeps the list sorted by start date', () => {
		const sp = withSprint({ sprints: [s2] } as SpaceDetail, s1);
		expect(sp.sprints.map((s) => s.id)).toEqual([s1.id, s2.id]);
	});
});
