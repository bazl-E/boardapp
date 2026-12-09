import { describe, expect, it } from 'vitest';
import { allowedTargets, isMoveAllowed, pruneWorkflow, workflowFor } from '../src/workflow';
import type { WorkflowRules } from '../src/workflow';

const restricted: WorkflowRules = {
	mode: 'restricted',
	transitions: [
		{ from: 'todo', to: 'doing' },
		{ from: 'doing', to: 'review' },
		{ from: '*', to: 'blocked' }
	],
	global: ['done']
};

describe('allowedTargets', () => {
	it('returns all in free mode', () => {
		expect(allowedTargets({ workflow: { mode: 'free', transitions: [], global: [] } }, null, 'todo')).toBe('all');
	});
	it('uses transitions, wildcard and global targets in restricted mode', () => {
		const got = allowedTargets({ workflow: restricted }, 'Task', 'todo');
		expect(got).not.toBe('all');
		expect([...(got as Set<string>)].sort()).toEqual(['blocked', 'doing', 'done', 'todo']);
		expect(isMoveAllowed({ workflow: restricted }, 'Task', 'todo', 'review')).toBe(false);
		expect(isMoveAllowed({ workflow: restricted }, 'Task', 'doing', 'review')).toBe(true);
	});
	it('lets items without a status go anywhere', () => {
		expect(allowedTargets({ workflow: restricted }, null, null)).toBe('all');
	});
	it('uses a per-work-type workflow when present (case-insensitive)', () => {
		const cfg = { workflow: { ...restricted, byType: { bug: { mode: 'free' as const, transitions: [], global: [] } } } };
		expect(allowedTargets(cfg, 'Bug', 'todo')).toBe('all');
		expect(allowedTargets(cfg, 'Task', 'todo')).not.toBe('all');
		expect(workflowFor(cfg, 'BUG').mode).toBe('free');
	});
	it('prunes rules that point at removed statuses', () => {
		const p = pruneWorkflow(restricted, new Set(['todo', 'doing', 'blocked']));
		expect(p.transitions).toEqual([
			{ from: 'todo', to: 'doing' },
			{ from: '*', to: 'blocked' }
		]);
		expect(p.global).toEqual([]);
	});
});
