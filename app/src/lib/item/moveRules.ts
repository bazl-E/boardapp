import type { Item, SpaceDetail } from '@boardapp/shared';
import { allowedTargets, mayMove, repoRole, rulesFor, type RepoRole } from '@boardapp/shared/workflow';

/** Client side of the workflow rules (who may move). Pure logic, unit tested; transition.ts adds the dialog and writes. */

/** The mover's rule role for an item: its repository's GitHub role, else the space permission. */
export function roleFor(space: Pick<SpaceDetail, 'repos' | 'viewerPermission'>, item: Pick<Item, 'repo'>): RepoRole | null {
	const repo = space.repos.find((r) => r.id === item.repo);
	if (repo?.viewerPermission) return repoRole(repo.viewerPermission);
	return space.viewerPermission === 'read' ? null : space.viewerPermission;
}

export type MoveItem = Pick<Item, 'id' | 'key' | 'type' | 'statusId' | 'repo' | 'assignees'> & { author?: { login: string } | null };

/**
 * Status ids `me` may move the item to: the workflow's allowed targets minus moves a rule keeps from them.
 * Board columns can be greyed out with it (drag targets); the status menus list only these.
 */
export function moveTargets(space: Pick<SpaceDetail, 'config' | 'statuses' | 'repos' | 'viewerPermission'>, item: MoveItem, me: string): Set<string> | 'all' {
	const allowed = allowedTargets(space.config, item.type, item.statusId);
	if (!space.config.workflow.rules?.length) return allowed;
	const role = roleFor(space, item);
	const ids = allowed === 'all' ? space.statuses.map((s) => s.id) : [...allowed];
	return new Set(ids.filter((to) => to === item.statusId || mayMove(rulesFor(space.config, item.type, item.statusId, to), role, me)));
}
