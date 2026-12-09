import type { SpaceConfig } from './domain';

export type WorkflowRules = { mode: 'free' | 'restricted'; transitions: { from: string; to: string; name?: string }[]; global: string[] };

/** The workflow that applies to a work type: its own entry in `workflow.byType` (case-insensitive), else the space workflow. */
export function workflowFor(config: Pick<SpaceConfig, 'workflow'>, workTypeName?: string | null): WorkflowRules {
	const wf = config.workflow;
	if (workTypeName && wf.byType) {
		const want = workTypeName.toLowerCase();
		for (const [name, rules] of Object.entries(wf.byType)) if (name.toLowerCase() === want) return rules;
	}
	return wf;
}

/**
 * Status ids an item may move to from `fromStatusId`.
 * Free mode returns 'all'. Restricted mode: the current status (no-op), every global target, and every
 * transition whose `from` is the current status or '*'. An item with no status may go anywhere.
 */
export function allowedTargets(
	config: Pick<SpaceConfig, 'workflow'>,
	workTypeName: string | null | undefined,
	fromStatusId: string | null | undefined
): Set<string> | 'all' {
	const rules = workflowFor(config, workTypeName);
	if (rules.mode !== 'restricted' || !fromStatusId) return 'all';
	const out = new Set<string>([fromStatusId, ...rules.global]);
	for (const t of rules.transitions) if (t.from === fromStatusId || t.from === '*') out.add(t.to);
	return out;
}

export function isMoveAllowed(
	config: Pick<SpaceConfig, 'workflow'>,
	workTypeName: string | null | undefined,
	fromStatusId: string | null | undefined,
	toStatusId: string
): boolean {
	const allowed = allowedTargets(config, workTypeName, fromStatusId);
	return allowed === 'all' || allowed.has(toStatusId);
}

/** Drop transitions and global targets that point at status ids that no longer exist. */
export function pruneWorkflow<T extends WorkflowRules>(rules: T, validStatusIds: Set<string>): T {
	return {
		...rules,
		transitions: rules.transitions.filter((t) => (t.from === '*' || validStatusIds.has(t.from)) && validStatusIds.has(t.to)),
		global: rules.global.filter((x) => validStatusIds.has(x))
	};
}
