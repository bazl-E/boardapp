import type { ItemDetail } from '@boardapp/shared';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '#lib/api.js';
import { qk } from '#lib/queries.js';
import { reverseKind, withRel, type RelKind } from './webLinks';

/**
 * Clones and causes links: a marker line in both issue bodies (webLinks.ts). Each side is a body PATCH that
 * keeps the description and web links; the other side's body is read fresh first.
 */
export async function setRel(
	qc: QueryClient,
	sid: string,
	a: { id: string; key: string },
	kind: RelKind,
	b: { id: string; key: string },
	op: 'add' | 'remove'
): Promise<void> {
	const [da, db] = await Promise.all([
		api('GET /items/:iid', { params: { iid: a.id }, query: { sid } }),
		api('GET /items/:iid', { params: { iid: b.id }, query: { sid } })
	]);
	const bodyA = withRel(da.body, { kind, id: b.id, key: b.key }, op);
	const bodyB = withRel(db.body, { kind: reverseKind(kind), id: a.id, key: a.key }, op);
	if (bodyA !== da.body) await api('PATCH /items/:iid', { params: { iid: a.id }, body: { sid, body: bodyA } });
	if (bodyB !== db.body) await api('PATCH /items/:iid', { params: { iid: b.id }, body: { sid, body: bodyB } });
	for (const [id, body] of [
		[a.id, bodyA],
		[b.id, bodyB]
	] as const) {
		qc.setQueryData<ItemDetail>(qk.item(id), (old) => (old ? { ...old, body } : old));
		qc.invalidateQueries({ queryKey: qk.item(id) });
	}
}
