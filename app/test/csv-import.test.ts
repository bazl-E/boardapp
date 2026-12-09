import { describe, expect, it } from 'vitest';
import { assigneeValues, buildRows, guessMapping, parseCsv } from '../src/lib/settings/csvImport';

const CSV = [
	'Summary,Issue key,Issue Type,Status,Priority,Labels,Labels,Assignee,Custom field (Story Points),Parent,Description',
	'Child task,OLD-2,Task,In Progress,High,ui,web,Riya K,3,OLD-1,"Line one\nline ""two"""',
	'Epic one,OLD-1,Epic,To Do,Unknown,,,,,,',
	',OLD-3,Task,Nope,,,,,,,'
].join('\r\n');

const ctx = {
	statuses: [
		{ id: 'st_todo', name: 'To Do' },
		{ id: 'st_prog', name: 'In Progress' }
	],
	priorities: [{ id: 'pr_high', name: 'High' }],
	types: ['Epic', 'Task'],
	users: { 'Riya K': 'riya-k' }
};

describe('csv import', () => {
	it('parses quoted, multiline cells and CRLF', () => {
		const rows = parseCsv(CSV);
		expect(rows).toHaveLength(4);
		expect(rows[1]![10]).toBe('Line one\nline "two"');
	});
	it('guesses the column mapping, including repeated Labels columns', () => {
		const m = guessMapping(parseCsv(CSV)[0]!);
		expect(m).toMatchObject({ summary: [0], key: [1], type: [2], status: [3], priority: [4], labels: [5, 6], assignee: [7], points: [8], parent: [9], description: [10] });
	});
	it('builds rows with ids, logins and problems, parents first', () => {
		const rows = parseCsv(CSV);
		const m = guessMapping(rows[0]!);
		const out = buildRows(rows, m, ctx);
		expect(out.map((r) => r.key)).toEqual(['OLD-1', 'OLD-3', 'OLD-2']);
		const child = out.find((r) => r.key === 'OLD-2')!;
		expect(child).toMatchObject({ title: 'Child task', type: 'Task', statusId: 'st_prog', priorityId: 'pr_high', labels: ['ui', 'web'], assignees: ['riya-k'], points: 3, parentKey: 'OLD-1' });
		expect(out.find((r) => r.key === 'OLD-1')!.problems).toEqual(['Priority "Unknown" is not in this space (left empty)']);
		expect(out.find((r) => r.key === 'OLD-3')!.problems).toContain('No summary');
		expect(assigneeValues(rows, m)).toEqual(['Riya K']);
	});
});
