import { describe, expect, it } from 'vitest';
import {
	addIteration,
	addOption,
	buildIterations,
	buildSelectOptions,
	deleteIteration,
	deleteOption,
	FieldOptionsError,
	iterationEnd,
	nextFreeStart,
	planSprintStart,
	renameOption,
	truncateIteration,
	reorderOptions,
	updateIteration,
	type IterationField,
	type SelectOption
} from '../src/fieldOptions';

const cur: SelectOption[] = [
	{ id: 'a', name: 'To Do', color: 'GRAY', description: '' },
	{ id: 'b', name: 'In Progress', color: 'BLUE', description: 'doing' },
	{ id: 'c', name: 'Done', color: 'GREEN', description: '' }
];
const ids = (l: { id?: string }[]) => l.map((o) => o.id);

describe('single-select options', () => {
	it('adds without dropping existing ids', () => {
		const out = addOption(cur, { name: 'Review', color: 'PURPLE' }, 2);
		expect(ids(out)).toEqual(['a', 'b', undefined, 'c']);
		expect(out[2]).toEqual({ name: 'Review', color: 'PURPLE', description: '' });
	});

	it('renames keeping the id and other values', () => {
		const out = renameOption(cur, 'b', 'Doing');
		expect(out[1]).toEqual({ id: 'b', name: 'Doing', color: 'BLUE', description: 'doing' });
		expect(ids(out)).toEqual(['a', 'b', 'c']);
	});

	it('reorders', () => {
		expect(ids(reorderOptions(cur, ['c', 'a', 'b']))).toEqual(['c', 'a', 'b']);
	});

	it('deletes only the named id', () => {
		expect(ids(deleteOption(cur, 'b'))).toEqual(['a', 'c']);
	});

	it('FAILS when an existing id is dropped by accident', () => {
		expect(() => buildSelectOptions(cur, [{ id: 'a', name: 'To Do' }, { id: 'c', name: 'Done' }])).toThrowError(FieldOptionsError);
		expect(() => reorderOptions(cur, ['a', 'b'])).toThrowError(/dropped/);
		// re-creating an option by name without its id is still a drop
		expect(() => buildSelectOptions(cur, [{ id: 'a', name: 'To Do' }, { name: 'In Progress' }, { id: 'c', name: 'Done' }])).toThrowError(/dropped/);
	});

	it('rejects stale, duplicate and empty input', () => {
		expect(() => buildSelectOptions(cur, [...cur, { id: 'zzz', name: 'X' }])).toThrowError(/stale/);
		expect(() => buildSelectOptions(cur, [...cur, { name: 'done' }])).toThrowError(/Duplicate/);
		expect(() => buildSelectOptions(cur, [...cur, { name: '  ' }])).toThrowError(/empty/);
		expect(() => buildSelectOptions(cur, [], ['a', 'b', 'c'])).toThrowError(/at least one/);
	});
});

const field: IterationField = {
	startDate: '2026-11-02',
	duration: 14,
	completedIterations: [{ id: 'i1', title: 'Sprint 1', startDate: '2026-11-02', duration: 14 }],
	iterations: [
		{ id: 'i2', title: 'Sprint 2', startDate: '2026-11-16', duration: 14 },
		{ id: 'i3', title: 'Sprint 3', startDate: '2026-11-30', duration: 14 }
	]
};

describe('iterations', () => {
	it('adds keeping every id, completed ones included', () => {
		const out = addIteration(field, { title: 'Sprint 4', startDate: '2026-12-14', duration: 14 });
		expect(ids(out.iterations)).toEqual(['i1', 'i2', 'i3', undefined]);
		expect(out.startDate).toBe('2026-11-02');
	});

	it('keeps completed iterations the caller did not mention', () => {
		const out = buildIterations(field, [
			{ id: 'i2', title: 'Sprint 2', startDate: '2026-11-16', duration: 14 },
			{ id: 'i3', title: 'Sprint 3', startDate: '2026-11-30', duration: 14 }
		]);
		expect(ids(out.iterations)).toEqual(['i1', 'i2', 'i3']);
	});

	it('updates and deletes by id', () => {
		expect(updateIteration(field, 'i3', { title: 'Big one', duration: 7 }).iterations[2]).toEqual({
			id: 'i3',
			title: 'Big one',
			startDate: '2026-11-30',
			duration: 7
		});
		expect(ids(deleteIteration(field, 'i3').iterations)).toEqual(['i1', 'i2']);
	});

	it('FAILS when an open iteration is dropped by accident', () => {
		expect(() => buildIterations(field, [{ id: 'i2', title: 'Sprint 2', startDate: '2026-11-16', duration: 14 }])).toThrowError(/dropped/);
	});

	it('computes inclusive end dates', () => {
		expect(iterationEnd('2026-11-30', 14)).toBe('2026-12-13');
	});
});

describe('sprint dates (GitHub keys iterations by date)', () => {
	const s1 = { id: 's1', title: 'Sprint 1', startDate: '2026-12-09', duration: 14 };
	const s2 = { id: 's2', title: 'Sprint 2', startDate: '2026-12-23', duration: 14 };
	const f = (its: typeof s1[], done: typeof s1[] = []): IterationField => ({ startDate: '2026-12-09', duration: 14, iterations: its, completedIterations: done });

	it('never sends two iterations with the same start date', () => {
		expect(() => updateIteration(f([s1, s2]), 's2', { startDate: '2026-12-09', duration: 15 })).toThrowError(FieldOptionsError);
		try {
			addIteration(f([s1]), { title: 'Dup', startDate: '2026-12-09', duration: 14 });
		} catch (e) {
			expect((e as FieldOptionsError).code).toBe('duplicate_start');
		}
	});

	it('truncates a sprint completed early so it ends today, at least one day, same id', () => {
		expect(truncateIteration(f([s1]), 's1', '2026-12-09')!.iterations).toEqual([{ ...s1, duration: 1 }]);
		expect(truncateIteration(f([s1]), 's1', '2026-12-15')!.iterations).toEqual([{ ...s1, duration: 7 }]);
		expect(truncateIteration(f([s1]), 's1', '2026-12-30')).toBeNull();
	});

	it('next free start comes after every iteration', () => {
		expect(nextFreeStart(f([s1]), '2026-12-09')).toBe('2026-12-23');
		expect(nextFreeStart(f([s1, s2]), '2026-12-23')).toBe('2027-01-06');
		expect(nextFreeStart(f([s1]), '2027-02-01')).toBe('2027-02-01');
	});

	it('starting cuts an earlier closed sprint and keeps every id, sorted', () => {
		const old = { ...s1, startDate: '2026-12-01' };
		const p = planSprintStart(f([old, s2]), 's2', { title: 'Sprint 2', startDate: '2026-12-09', duration: 14 }, new Set(['s1']), new Set());
		expect(p.input.iterations).toEqual([
			{ id: 's1', title: 'Sprint 1', startDate: '2026-12-01', duration: 8 },
			{ id: 's2', title: 'Sprint 2', startDate: '2026-12-09', duration: 14 }
		]);
	});

	it('starting on the day a closed sprint started moves the start past it, keeping the end date', () => {
		const cut = { ...s1, duration: 1 };
		const p = planSprintStart(f([cut, s2]), 's2', { title: 'Sprint 2', startDate: '2026-12-09', duration: 15 }, new Set(['s1']), new Set());
		expect(p).toMatchObject({ startDate: '2026-12-10', duration: 14 });
		expect(p.input.iterations.map((i) => [i.id, i.startDate, i.duration])).toEqual([
			['s1', '2026-12-09', 1],
			['s2', '2026-12-10', 14]
		]);
	});

	it('a closed sprint completed on its first day, never cut, shrinks to 1 day and the next starts the day after', () => {
		const p = planSprintStart(f([s1, s2]), 's2', { title: 'Sprint 2', startDate: '2026-12-09', duration: 14 }, new Set(['s1']), new Set(), new Map([['s1', '2026-12-09T08:07:52Z']]));
		expect(p).toMatchObject({ startDate: '2026-12-10', duration: 13 });
		expect(p.input.iterations.map((i) => [i.id, i.startDate, i.duration])).toEqual([
			['s1', '2026-12-09', 1],
			['s2', '2026-12-10', 13]
		]);
	});

	it('a closed sprint is cut to its completion day when that is before the new start', () => {
		const old = { ...s1, startDate: '2026-12-01' };
		const p = planSprintStart(f([old, s2]), 's2', { title: 'Sprint 2', startDate: '2026-12-09', duration: 14 }, new Set(['s1']), new Set(), new Map([['s1', '2026-12-05T10:00:00Z']]));
		expect(p.input.iterations.map((i) => [i.id, i.startDate, i.duration])).toEqual([
			['s1', '2026-12-01', 5],
			['s2', '2026-12-09', 14]
		]);
	});

	it('later future sprints that would overlap move after the started one', () => {
		const s3 = { id: 's3', title: 'Sprint 3', startDate: '2027-01-06', duration: 14 };
		const p = planSprintStart(f([s2, s3]), 's2', { title: 'Sprint 2', startDate: '2026-12-23', duration: 21 }, new Set(), new Set());
		expect(p.input.iterations.map((i) => [i.id, i.startDate])).toEqual([
			['s2', '2026-12-23'],
			['s3', '2027-01-13']
		]);
	});

	it('refuses to overlap a sprint that is still active', () => {
		expect(() => planSprintStart(f([s1, s2]), 's2', { title: 'Sprint 2', startDate: '2026-12-15', duration: 14 }, new Set(), new Set(['s1']))).toThrowError(/still active/);
	});
});
