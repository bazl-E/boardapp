import type { Repo, SpaceConfig } from '@boardapp/shared';

/**
 * The repository a new item goes to, for spaces that link several. Order: the person's own pick, then the parent's
 * repository (a sub-task stays next to its story), then the space's default, then the first linked repository.
 * A pick or parent outside the space's repositories is ignored.
 */
export function createRepoId(
	space: { repos: Pick<Repo, 'id'>[]; config: Pick<SpaceConfig, 'defaultRepo'> },
	picked: string,
	parentRepo: string | null | undefined
): string {
	const ids = new Set(space.repos.map((r) => r.id));
	if (picked && ids.has(picked)) return picked;
	if (parentRepo && ids.has(parentRepo)) return parentRepo;
	if (space.config.defaultRepo && ids.has(space.config.defaultRepo)) return space.config.defaultRepo;
	return space.repos[0]?.id ?? '';
}
