import type { FieldWrite } from '@boardapp/shared/api';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { invalid } from './errors';

/** Builds one GraphQL document with several aliased mutations (executed in order by GitHub). */
export class MutationBuilder {
	private decls: string[] = [];
	private parts: string[] = [];
	vars: Record<string, unknown> = {};
	private n = 0;

	v(type: string, value: unknown): string {
		const name = 'v' + this.n++;
		this.decls.push(`$${name}: ${type}`);
		this.vars[name] = value;
		return '$' + name;
	}
	add(alias: string, text: string): this {
		this.parts.push(`${alias}: ${text}`);
		return this;
	}
	get size(): number {
		return this.parts.length;
	}
	build(name: string): string {
		return `mutation ${name}(${this.decls.join(', ')}) {\n${this.parts.join('\n')}\n}`;
	}
}

const FIELD_KEYS: Record<FieldWrite['field'], keyof SpaceConfig['fields']> = {
	status: 'status',
	priority: 'priority',
	sprint: 'sprint',
	points: 'points',
	due: 'due'
};

export function fieldIdFor(cfg: SpaceConfig, field: FieldWrite['field']): string {
	const id = cfg.fields[FIELD_KEYS[field]];
	if (!id) throw invalid(`The space has no ${field} field`);
	return id;
}

export function fieldValue(w: FieldWrite): Record<string, unknown> | null {
	if (w.value === null) return null;
	switch (w.field) {
		case 'status':
		case 'priority':
			return { singleSelectOptionId: w.value };
		case 'sprint':
			return { iterationId: w.value };
		case 'points':
			return { number: w.value };
		case 'due':
			return { date: w.value };
	}
}

/** Add a set or clear of one Project field value. */
export function addFieldWrite(mb: MutationBuilder, alias: string, cfg: SpaceConfig, projectId: string, itemId: string, w: FieldWrite): void {
	const p = mb.v('ID!', projectId);
	const i = mb.v('ID!', itemId);
	const f = mb.v('ID!', fieldIdFor(cfg, w.field));
	const val = fieldValue(w);
	if (val === null) mb.add(alias, `clearProjectV2ItemFieldValue(input: { projectId: ${p}, itemId: ${i}, fieldId: ${f} }) { clientMutationId }`);
	else mb.add(alias, `updateProjectV2ItemFieldValue(input: { projectId: ${p}, itemId: ${i}, fieldId: ${f}, value: ${mb.v('ProjectV2FieldValue!', val)} }) { clientMutationId }`);
}

/** Set a NUMBER field of a Project item, or clear it with null (time tracking fields). */
export function addNumberWrite(mb: MutationBuilder, alias: string, projectId: string, itemId: string, fieldId: string, value: number | null): void {
	const p = mb.v('ID!', projectId);
	const i = mb.v('ID!', itemId);
	const f = mb.v('ID!', fieldId);
	if (value === null) mb.add(alias, `clearProjectV2ItemFieldValue(input: { projectId: ${p}, itemId: ${i}, fieldId: ${f} }) { clientMutationId }`);
	else mb.add(alias, `updateProjectV2ItemFieldValue(input: { projectId: ${p}, itemId: ${i}, fieldId: ${f}, value: ${mb.v('ProjectV2FieldValue!', { number: value })} }) { clientMutationId }`);
}

export function addClose(mb: MutationBuilder, alias: string, issueId: string, reason: 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE' = 'COMPLETED', duplicateOf?: string): void {
	const id = mb.v('ID!', issueId);
	const r = mb.v('IssueClosedStateReason', reason);
	const dup = duplicateOf ? `, duplicateIssueId: ${mb.v('ID', duplicateOf)}` : '';
	mb.add(alias, `closeIssue(input: { issueId: ${id}, stateReason: ${r}${dup} }) { issue { id state } }`);
}

export function addReopen(mb: MutationBuilder, alias: string, issueId: string): void {
	mb.add(alias, `reopenIssue(input: { issueId: ${mb.v('ID!', issueId)} }) { issue { id state } }`);
}

/** Make `childId` a sub-issue of `parentId`. */
export function addSubIssue(mb: MutationBuilder, alias: string, parentId: string, childId: string): void {
	mb.add(alias, `addSubIssue(input: { issueId: ${mb.v('ID!', parentId)}, subIssueId: ${mb.v('ID!', childId)} }) { issue { id } }`);
}

/** Link mutations whose inputs are all `ID!` (sub-issues, dependencies). */
export type LinkMutation = 'addSubIssue' | 'removeSubIssue' | 'addBlockedBy' | 'removeBlockedBy';
export function addLink(mb: MutationBuilder, alias: string, field: LinkMutation, input: Record<string, string>): void {
	const args = Object.entries(input)
		.map(([k, v]) => `${k}: ${mb.v('ID!', v)}`)
		.join(', ');
	mb.add(alias, `${field}(input: { ${args} }) { clientMutationId }`);
}

/** With `withOrder`, the payload carries the first 100 items in the new order (`items.nodes[].id`). */
export function addPosition(mb: MutationBuilder, alias: string, projectId: string, itemId: string, afterId: string | null, withOrder = false): void {
	const p = mb.v('ID!', projectId);
	const i = mb.v('ID!', itemId);
	const a = afterId ? `, afterId: ${mb.v('ID', afterId)}` : '';
	const out = withOrder ? 'clientMutationId items(first: 100) { nodes { id } }' : 'clientMutationId';
	mb.add(alias, `updateProjectV2ItemPosition(input: { projectId: ${p}, itemId: ${i}${a} }) { ${out} }`);
}
