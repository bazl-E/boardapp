import { buildSchema, getVariableValues, parse, validate, type GraphQLSchema, type OperationDefinitionNode } from 'graphql';
import { describe, expect, it } from 'vitest';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { defaultConfig } from '@boardapp/shared/config';
import { addIteration, buildSelectOptions, deleteIteration, type IterationField, type SelectOption } from '@boardapp/shared/fieldOptions';
import { DEFAULT_PRIORITIES, desiredStatusOptions } from '../src/handlers/spaces';
import schemaSdl from './fixtures/github-schema.graphql?raw';
import { DOCS } from '../src/gql-docs';
import { addClose, addFieldWrite, addLink, addNumberWrite, addPosition, addReopen, addSubIssue, MutationBuilder } from '../src/gql';
import { addBlocked, addBodyUpdate, addCommentTo, addMoveChild, addRelates } from '../src/handlers/items-merge';

/**
 * Validates every GraphQL document the Worker sends against GitHub's public schema
 * (downloaded from docs.github.com/public/fpt/schema.docs.graphql into test/fixtures).
 * Static documents live in src/gql-docs.ts; dynamic ones (aliased batches) are built here
 * with the same helpers the handlers use.
 */

let schema: GraphQLSchema | undefined;
function getSchema(): GraphQLSchema {
	// assumeValid: GitHub's own SDL breaks graphql-js's deprecation consistency rules
	// (deprecated implementation fields of non-deprecated interface fields); documents are still fully validated.
	schema ??= buildSchema(schemaSdl, { assumeValidSDL: true, assumeValid: true });
	return schema;
}

function cfg(): SpaceConfig {
	const c = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R_1', type: 'scrum' });
	c.fields = { status: 'F_s', priority: 'F_p', sprint: 'F_i', points: 'F_n', due: 'F_d' };
	return c;
}

/** Samples of every dynamic document shape the handlers can build. */
function dynamicDocs(): Record<string, string> {
	const c = cfg();
	const out: Record<string, string> = {};
	const build = (name: string, fn: (mb: MutationBuilder) => void) => {
		const mb = new MutationBuilder();
		fn(mb);
		out[name] = mb.build(name);
	};
	build('SetField', (mb) => {
		addFieldWrite(mb, 'status', c, 'P', 'I', { field: 'status', value: 'opt' });
		addFieldWrite(mb, 'priority', c, 'P', 'I', { field: 'priority', value: 'opt' });
		addFieldWrite(mb, 'sprint', c, 'P', 'I', { field: 'sprint', value: 'it' });
		addFieldWrite(mb, 'points', c, 'P', 'I', { field: 'points', value: 3 });
		addFieldWrite(mb, 'due', c, 'P', 'I', { field: 'due', value: '2026-12-31' });
		addFieldWrite(mb, 'clear', c, 'P', 'I', { field: 'sprint', value: null });
	});
	build('SetTimeFields', (mb) => {
		addNumberWrite(mb, 'spent', 'P', 'I', 'F1', 2.5);
		addNumberWrite(mb, 'remaining', 'P', 'I', 'F2', null);
	});
	build('ResetStatus', (mb) => addFieldWrite(mb, 'set', c, 'P', 'I', { field: 'status', value: 'opt' }));
	build('BatchResetStatus', (mb) => {
		addReopen(mb, 'c0', 'I');
		addFieldWrite(mb, 's0', c, 'P', 'I', { field: 'status', value: 'opt' });
		addClose(mb, 'c3', 'I2', 'COMPLETED');
		addFieldWrite(mb, 's3', c, 'P', 'I2', { field: 'status', value: 'opt2' });
	});
	build('Batch', (mb) => {
		addClose(mb, 'c0', 'I');
		addFieldWrite(mb, 'o0', c, 'P', 'I', { field: 'status', value: 'opt' });
		addReopen(mb, 'c1', 'I2');
		addFieldWrite(mb, 'o1', c, 'P', 'I2', { field: 'status', value: 'opt' });
		addPosition(mb, 'o2', 'P', 'I3', 'I');
	});
	build('MoveStatus', (mb) => addFieldWrite(mb, 'm0', c, 'P', 'I', { field: 'status', value: 'opt' }));
	build('CloseItem', (mb) => {
		addClose(mb, 'close', 'I', 'NOT_PLANNED');
		addFieldWrite(mb, 'status', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('CloseIssue', (mb) => addClose(mb, 'close', 'I', 'COMPLETED'));
	build('CloseDuplicate', (mb) => addClose(mb, 'close', 'I', 'DUPLICATE', 'I2'));
	build('ReopenIssue', (mb) => addReopen(mb, 'reopen', 'I'));
	build('CloseAndSet', (mb) => {
		addClose(mb, 'state', 'I', 'COMPLETED');
		addFieldWrite(mb, 'set', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('ReopenAndSet', (mb) => {
		addReopen(mb, 'state', 'I');
		addFieldWrite(mb, 'set', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('FixClose', (mb) => {
		addClose(mb, 'state', 'I', 'COMPLETED');
		addFieldWrite(mb, 'set', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('FixReopen', (mb) => {
		addReopen(mb, 'state', 'I');
		addFieldWrite(mb, 'set', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('MoveStatusSettle', (mb) => {
		addClose(mb, 'c0', 'I', 'COMPLETED');
		addFieldWrite(mb, 's0', c, 'P', 'I', { field: 'status', value: 'opt' });
	});
	build('UndoClose', (mb) => addReopen(mb, 'undo', 'I'));
	build('UndoReopen', (mb) => addClose(mb, 'undo', 'I', 'NOT_PLANNED'));
	build('Rank', (mb) => {
		addPosition(mb, 'top', 'P', 'I', null);
		addPosition(mb, 'after', 'P', 'I', 'I2', true);
	});
	build('CreateItemFields', (mb) => {
		addClose(mb, 'close', 'I');
		addFieldWrite(mb, 'f0', c, 'P', 'I', { field: 'status', value: 'opt' });
		addSubIssue(mb, 'parent', 'PARENT', 'I');
		addPosition(mb, 'pos', 'P', 'I', null);
	});
	build('AddChild', (mb) => addLink(mb, 'r', 'addSubIssue', { issueId: 'A', subIssueId: 'B' }));
	build('RemoveChild', (mb) => addLink(mb, 'r', 'removeSubIssue', { issueId: 'A', subIssueId: 'B' }));
	build('AddBlockedBy', (mb) => addLink(mb, 'r', 'addBlockedBy', { issueId: 'A', blockingIssueId: 'B' }));
	build('RemoveBlockedBy', (mb) => addLink(mb, 'r', 'removeBlockedBy', { issueId: 'A', blockingIssueId: 'B' }));
	// Bulk merge (items-merge.ts): every change kind one step can send.
	build('MergeKeep', (mb) => addBodyUpdate(mb, 'm0', 'I', 'text'));
	build('MergeItem', (mb) => {
		addMoveChild(mb, 'm0', 'K', 'C');
		addBlocked(mb, 'm1', 'removeBlockedBy', 'I', 'X');
		addBlocked(mb, 'm2', 'addBlockedBy', 'K', 'X');
		addBodyUpdate(mb, 'm3', 'Y', 'text');
		addCommentTo(mb, 'm4', 'I', 'text');
		addClose(mb, 'm5', 'I', 'DUPLICATE', 'K');
		addFieldWrite(mb, 'm6', c, 'P', 'PI', { field: 'status', value: 'opt' });
	});
	build('MergeRelates', (mb) => addRelates(mb, 'm0', 'K', 'R'));
	build('MergeMentions', (mb) => addCommentTo(mb, 'm0', 'K', 'text'));
	build('MergeSummary', (mb) => addCommentTo(mb, 'm0', 'K', 'text'));
	return out;
}

function allDocs(): Record<string, string> {
	return { ...DOCS, ...dynamicDocs() };
}

function check(doc: string): string[] {
	try {
		return validate(getSchema(), parse(doc)).map((e) => e.message);
	} catch (e) {
		return ['parse: ' + (e as Error).message];
	}
}

describe('GitHub GraphQL schema', () => {
	it('loads the schema fixture', () => {
		const s = getSchema();
		expect(s.getMutationType()?.getFields().updateProjectV2Field).toBeDefined();
	});

	it('every document the Worker sends is valid', () => {
		const invalid: string[] = [];
		for (const [name, doc] of Object.entries(allDocs())) {
			const errors = check(doc);
			if (errors.length) invalid.push(`${name}:\n  - ${errors.join('\n  - ')}`);
		}
		expect(invalid, `Invalid GraphQL documents:\n${invalid.join('\n')}`).toEqual([]);
	});

	it('every document is named after its key (the test mock matches on it)', () => {
		for (const [name, doc] of Object.entries(allDocs())) expect(doc).toMatch(new RegExp(`^\\s*(query|mutation) ${name}\\b`));
	});

	it('no GraphQL operation is written inline outside gql-docs.ts', () => {
		const files = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
		const offenders: string[] = [];
		for (const [path, src] of Object.entries(files)) {
			if (path.endsWith('/gql-docs.ts')) continue;
			const m = src.match(/`\s*(query|mutation)\s+[A-Z]\w*\s*[({]/g);
			if (m) offenders.push(`${path}: ${m.join(', ')}`);
		}
		expect(offenders).toEqual([]);
	});

	it('catches a wrong field, argument or input field (negative control)', () => {
		expect(check(`query X($id: ID!) { node(id: $id) { ... on Issue { blockedByIssues { totalCount } } } }`).join()).toMatch(/blockedByIssues/);
		expect(check(`mutation X($i: ID!) { addBlockedBy(input: { issueId: $i, blockerId: $i }) { clientMutationId } }`).join()).toMatch(/blockerId|blockingIssueId/);
	});

	it('variables the handlers send coerce to the declared input types', () => {
		const statusNow: SelectOption[] = [
			{ id: 'f75ad846', name: 'Todo', color: 'GRAY', description: '' },
			{ id: '47fc9ee4', name: 'In Progress', color: 'YELLOW', description: '' },
			{ id: '98236657', name: 'Done', color: 'PURPLE', description: '' }
		];
		const { desired, deletes } = desiredStatusOptions(statusNow);
		const iters: IterationField = {
			startDate: '2026-12-01',
			duration: 14,
			iterations: [{ id: 'it1', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 }],
			completedIterations: [{ id: 'it0', title: 'Sprint 0', startDate: '2026-11-17', duration: 14 }]
		};
		const cases: [string, string, Record<string, unknown>][] = [
			['UpdateField', DOCS.UpdateField, { input: { fieldId: 'F', singleSelectOptions: buildSelectOptions(statusNow, desired, deletes) } }],
			['CreateField priority', DOCS.CreateField, { input: { projectId: 'P', dataType: 'SINGLE_SELECT', name: 'Priority', singleSelectOptions: DEFAULT_PRIORITIES.map((p) => ({ ...p, description: '' })) } }],
			['CreateField sprint', DOCS.CreateField, { input: { projectId: 'P', dataType: 'ITERATION', name: 'Sprint', iterationConfiguration: { startDate: '2026-12-09', duration: 14, iterations: [] } } }],
			['CreateField points', DOCS.CreateField, { input: { projectId: 'P', dataType: 'NUMBER', name: 'Story points' } }],
			['CreateField due', DOCS.CreateField, { input: { projectId: 'P', dataType: 'DATE', name: 'Due date' } }],
			['UpdateIterations add', DOCS.UpdateIterations, { input: { fieldId: 'F', iterationConfiguration: addIteration(iters, { title: 'Sprint 2', startDate: '2026-12-15', duration: 14 }) } }],
			['UpdateIterations delete', DOCS.UpdateIterations, { input: { fieldId: 'F', iterationConfiguration: deleteIteration(iters, 'it1') } }],
			['React', DOCS.React, { id: 'C', content: 'THUMBS_UP' }],
			['Unreact', DOCS.Unreact, { id: 'C', content: 'THUMBS_UP' }],
			['Search', DOCS.Search, { q: 'smoke is:issue repo:a/b', after: null }],
			['Members', DOCS.Members, { owner: 'a', name: 'b', q: null }]
		];
		const c = cfg();
		for (const w of [
			{ field: 'status', value: 'opt' },
			{ field: 'sprint', value: 'it1' },
			{ field: 'points', value: 3 },
			{ field: 'due', value: '2026-12-31' }
		] as const) {
			const mb = new MutationBuilder();
			addFieldWrite(mb, 'w', c, 'P', 'I', w);
			cases.push([`SetField ${w.field}`, mb.build('SetField'), mb.vars]);
		}
		const dup = new MutationBuilder();
		addClose(dup, 'c', 'I', 'DUPLICATE', 'I2');
		cases.push(['CloseDuplicate', dup.build('CloseDuplicate'), dup.vars]);

		const bad: string[] = [];
		for (const [name, doc, vars] of cases) {
			const op = parse(doc).definitions.find((d): d is OperationDefinitionNode => d.kind === 'OperationDefinition')!;
			const r = getVariableValues(getSchema(), op.variableDefinitions ?? [], vars);
			if ('errors' in r && r.errors?.length) bad.push(`${name}: ${r.errors.map((e) => e.message).join('; ')}`);
		}
		expect(bad).toEqual([]);
	});

	it('built-in Project workflows can be listed but not disabled (why items.ts re-asserts the status)', () => {
		const s = getSchema();
		const project = (s.getType('ProjectV2') as unknown as { getFields(): Record<string, unknown> }).getFields();
		expect(project.workflows).toBeDefined();
		const wf = Object.keys((s.getType('ProjectV2Workflow') as unknown as { getFields(): object }).getFields());
		expect(wf).toContain('enabled');
		const workflowMutations = Object.keys(s.getMutationType()!.getFields()).filter((m) => /workflow/i.test(m));
		// If GitHub adds an update/enable/disable mutation, this fails: switch to disabling the closed/reopened workflows.
		expect(workflowMutations).toEqual(['deleteProjectV2Workflow']);
	});

	it('input shapes the handlers send match the schema', () => {
		const s = getSchema();
		const fields = (t: string) => Object.keys((s.getType(t) as unknown as { getFields(): object }).getFields());
		// Option ids are resent so GitHub keeps item values (architecture: "lists are replaced whole").
		expect(fields('ProjectV2SingleSelectFieldOptionInput')).toEqual(expect.arrayContaining(['id', 'name', 'color', 'description']));
		expect(fields('ProjectV2Iteration')).toEqual(expect.arrayContaining(['id', 'title', 'startDate', 'duration']));
		expect(fields('ProjectV2IterationFieldConfigurationInput')).toEqual(expect.arrayContaining(['startDate', 'duration', 'iterations']));
	});
});
