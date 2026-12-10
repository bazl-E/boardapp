// Mock side of the bulk move to another space (the `transfer` batch op), wrapped around the mock's POST /batch
// like the Worker: the target repo must be linked to the target space and both spaces writable.
import { MockError, type MockServer } from '../mock/mockServer';
import { ME } from '../mock/seed';

type Handler = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type Result = { ok: boolean; item?: unknown; error?: string };

const installed = new WeakSet<MockServer>();

export function installMoveMock(server: MockServer): void {
	if (installed.has(server)) return;
	installed.add(server);
	const r = server.routes as unknown as Record<string, Handler>;
	const batch = r['POST /batch']!;
	r['POST /batch'] = (i) => {
		const ops = i.body.ops as any[];
		if (!ops.some((op) => op.op === 'transfer')) return batch(i);
		const s = server.st(i.body.sid);
		const results: (Result | null)[] = ops.map(() => null);
		const movedTo = new Map<string, string[]>();
		const oldIds: string[] = [];
		ops.forEach((op, n) => {
			if (op.op !== 'transfer') return;
			try {
				server.write(s);
				if (op.toSid === i.body.sid) throw new MockError(400, 'invalid', 'Pick another space to move to');
				const t = server.st(op.toSid);
				if (t.permission === 'read') throw new MockError(403, 'forbidden', `You cannot add items to ${t.space.key}`);
				const repo = t.repos.find((x) => x.id === op.repoId);
				if (!repo) throw new MockError(400, 'invalid', 'The repository is not linked to that space');
				const k = s.items.findIndex((x) => x.id === op.itemId);
				if (k < 0) throw new MockError(404, 'not_found', 'Item not found');
				const it = s.items[k]!;
				if (op.statusId && !t.statuses.some((x) => x.id === op.statusId)) throw new MockError(400, 'invalid', `No such status in ${t.space.key}`);
				const statusId = op.statusId ?? t.config.boards[0]?.columns[0]?.statuses[0] ?? t.statuses[0]?.id ?? null;
				const done = t.statuses.find((x) => x.id === statusId)?.category === 'done';
				const sameRepo = it.repo === repo.id;
				const number = sameRepo ? it.number : Math.max(0, ...t.items.filter((x) => x.repo === repo.id).map((x) => x.number)) + 1;
				const id = sameRepo ? it.id : `I_${number}_${t.space.key}`;
				s.items.splice(k, 1);
				t.items.push({
					...it,
					id,
					repo: repo.id,
					repoName: repo.fullName,
					number,
					key: t.repos.length > 1 ? `${t.space.key}-${repo.name}-${number}` : `${t.space.key}-${number}`,
					// Project fields belong to the old space: the item starts fresh in the target's first column.
					projectItemId: `PVTI_moved_${id}`,
					// Optional mapping (single-item move): the chosen status and work type.
					statusId,
					type: op.type ?? it.type,
					state: done ? 'CLOSED' : 'OPEN',
					stateReason: done ? 'COMPLETED' : it.state === 'CLOSED' ? 'REOPENED' : it.stateReason,
					priorityId: null,
					sprintId: null,
					points: null,
					parentId: null,
					position: Math.max(0, ...t.items.map((x) => x.position)) + 1000,
					updatedAt: new Date().toISOString()
				});
				for (const child of s.items) if (child.parentId === it.id) child.parentId = null;
				movedTo.set(t.space.id, [...(movedTo.get(t.space.id) ?? []), id]);
				oldIds.push(it.id);
				results[n] = { ok: true };
			} catch (e) {
				results[n] = { ok: false, error: (e as Error).message };
			}
		});
		const keep = ops.filter((op) => op.op !== 'transfer');
		const out = (keep.length ? batch({ ...i, body: { ...i.body, ops: keep } }) : { results: [] }) as { results: Result[]; retryAfter?: number };
		let k = 0;
		const merged = results.map((x) => x ?? out.results[k++]!);
		const at = new Date().toISOString();
		if (oldIds.length) server.emit(s.space.id, { t: 'items', ids: oldIds, by: ME.login, at });
		for (const [sid, ids] of movedTo) server.emit(sid, { t: 'items', ids, by: ME.login, at });
		return out.retryAfter ? { results: merged, retryAfter: out.retryAfter } : { results: merged };
	};
}
