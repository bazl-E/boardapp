// Row 40: which work types use a status, for the status chips in the board settings. A type uses a status when its
// workflow (its own `workflow.byType` entry, else the space workflow) is free, or names the status in a transition
// or as a global target.
import type { SpaceConfig } from '@boardapp/shared';
import { workflowFor } from '@boardapp/shared';

/** Work type names in the space: the configured levels, highest level first, then by name. */
export function spaceTypes(config: Pick<SpaceConfig, 'workTypes'>): string[] {
	return Object.entries(config.workTypes.levels)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([n]) => n);
}

export function typesUsingStatus(config: Pick<SpaceConfig, 'workflow' | 'workTypes'>, statusId: string): string[] {
	return spaceTypes(config).filter((t) => {
		const wf = workflowFor(config, t);
		if (wf.mode === 'free') return true;
		return wf.global.includes(statusId) || wf.transitions.some((x) => x.from === statusId || x.to === statusId);
	});
}

/**
 * Chip text: null when the space has no per-type workflows (every type shares one workflow, nothing to tell),
 * "All work types", "No work types", or the names.
 */
export function statusTypesText(config: Pick<SpaceConfig, 'workflow' | 'workTypes'>, statusId: string): string | null {
	if (!config.workflow.byType || !Object.keys(config.workflow.byType).length) return null;
	const all = spaceTypes(config);
	const used = typesUsingStatus(config, statusId);
	if (!used.length) return 'No work types';
	if (used.length === all.length) return 'All work types';
	return used.join(', ');
}
