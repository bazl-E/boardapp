// Starred spaces and items (D1, per person): one query shared by the top bar Starred menu, the space header and the item view.
import type { Star, StarKind } from '@boardapp/shared';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '../api';
import { toastError } from '../toast.svelte';
import { isStarred } from './starList';

export { isStarred, starGroups } from './starList';

export const starsKey = ['me', 'stars'] as const;
export const fetchStars = () => api('GET /me/stars');

export interface StarTarget {
	kind: StarKind;
	targetId: string;
	spaceId: string;
	key?: string | null;
	title?: string | null;
}

/** Add or remove a star, updating the shared list at once and rolling back when the server refuses. Returns the new state. */
export async function toggleStar(qc: QueryClient, t: StarTarget): Promise<boolean> {
	const before = qc.getQueryData<{ stars: Star[] }>(starsKey);
	const on = isStarred(before?.stars, t.kind, t.targetId);
	const rest = (before?.stars ?? []).filter((s) => !(s.kind === t.kind && s.targetId === t.targetId));
	const optimistic: Star = { kind: t.kind, targetId: t.targetId, spaceId: t.spaceId, key: t.key ?? null, title: t.title ?? null, createdAt: new Date().toISOString() };
	qc.setQueryData(starsKey, { stars: on ? rest : [optimistic, ...rest] });
	try {
		if (on) await api('DELETE /me/stars', { body: { kind: t.kind, targetId: t.targetId } });
		else await api('PUT /me/stars', { body: { kind: t.kind, targetId: t.targetId, spaceId: t.spaceId, key: t.key ?? null, title: t.title ?? null } });
		await qc.invalidateQueries({ queryKey: starsKey });
		return !on;
	} catch (e) {
		qc.setQueryData(starsKey, before);
		toastError(e, on ? 'Could not remove the star' : 'Could not add the star');
		return on;
	}
}
