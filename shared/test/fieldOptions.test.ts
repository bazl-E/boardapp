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
	renameOption,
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
