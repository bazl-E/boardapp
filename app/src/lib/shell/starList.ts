// Pure helpers for starred spaces and items (no Svelte state, so unit tests can import them).
import type { Star, StarKind } from '@boardapp/shared';

export const isStarred = (stars: Star[] | undefined, kind: StarKind, targetId: string | undefined) =>
	!!targetId && !!stars?.some((s) => s.kind === kind && s.targetId === targetId);

/** Starred spaces and items for the menu: spaces first (by name), then items (newest first). */
export function starGroups(stars: Star[]): { spaces: Star[]; items: Star[] } {
	return {
		spaces: stars.filter((s) => s.kind === 'space').sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '')),
		items: stars.filter((s) => s.kind === 'item').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
	};
}
