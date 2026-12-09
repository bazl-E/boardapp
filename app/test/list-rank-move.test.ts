// Round 4 list view: manual rank (rankMove, canRank) and bulk move to another space (helpers and the mock).
import { describe, expect, it } from 'vitest';
import type { Item, SpaceDetail } from '@boardapp/shared';
import { BatchOp } from '@boardapp/shared';
import { canRank, rankMove } from '../src/lib/list/view';
import { moveOps, moveSummary, writableRepos } from '../src/lib/backlog/bulk';
import { installMoveMock } from '../src/lib/backlog/mock-move';
import { MockServer } from '../src/lib/mock/mockServer';

const it3 = (positions: number[]) => positions.map((position, k) => ({ id: `I_${k}`, position }) as Item);

describe('manual rank', () => {
	it('only on the plain list', () => {
		expect(canRank(null, 'none', false)).toBe(true);
		expect(canRank({ col: 'key', dir: 'asc' }, 'none', false)).toBe(false);
		expect(canRank(null, 'status', false)).toBe(false);
		expect(canRank(null, 'none', true)).toBe(false);
	});

	it('places a row after its new previous neighbour, with a position between the neighbours', () => {
		const rows = it3([10, 20, 30, 40]);
		// Down one: row 0 goes after row 1.
		expect(rankMove(rows, 0, 1)).toEqual({ afterItemId: 'I_1', position: 25 });
		// To the top: no previous row.
		expect(rankMove(rows, 3, 0)).toEqual({ afterItemId: null, position: 9 });
		// To the bottom.
		expect(rankMove(rows, 0, 3)).toEqual({ afterItemId: 'I_3', position: 41 });
		// Up one from the middle: goes after row 0.
		expect(rankMove(rows, 2, 1)).toEqual({ afterItemId: 'I_0', position: 15 });
	});

	it('does nothing for no-op or out-of-range moves', () => {
		const rows = it3([1, 2]);
		expect(rankMove(rows, 1, 1)).toBeNull();
		expect(rankMove(rows, 0, -1)).toBeNull();
		expect(rankMove(rows, 1, 2)).toBeNull();
	});
});

describe('move to another space', () => {
	const repo = (id: string, viewerPermission: 'READ' | 'WRITE' | 'ADMIN') => ({ id, owner: 'acme', name: id, fullName: `acme/${id}`, private: false, viewerPermission, hasIssueTypes: true });

	it('offers only writable repos of writable spaces', () => {
		const d = { viewerPermission: 'write', repos: [repo('a', 'READ'), repo('b', 'WRITE'), repo('c', 'ADMIN')] } as Pick<SpaceDetail, 'viewerPermission' | 'repos'>;
		expect(writableRepos(d).map((r) => r.id)).toEqual(['b', 'c']);
		expect(writableRepos({ ...d, viewerPermission: 'read' })).toEqual([]);
		expect(writableRepos(undefined)).toEqual([]);
	});

	it('builds valid transfer ops and a summary that lists what moves', () => {
		const ops = moveOps(['I_1', 'I_2'], 'sp_ops', 'R_ops');
		for (const op of ops) expect(BatchOp.parse(op)).toEqual(op);
		const items = Array.from({ length: 10 }, (_, k) => ({ key: `APP-${k + 1}`, title: `T${k}` }));
		expect(moveSummary(items.slice(0, 1), 'Ops', 'acme/ops')).toMatch(/^APP-1 moves to Ops \(acme\/ops\)\./);
		expect(moveSummary(items.slice(0, 3), 'Ops', 'acme/ops')).toMatch(/^APP-1, APP-2 and APP-3 move to Ops/);
		expect(moveSummary(items, 'Ops', 'acme/ops')).toMatch(/APP-8 and 2 more move/);
	});

	it('the mock moves items into the other space, refuses bad targets and keeps other ops working', async () => {
		const server = new MockServer();
		installMoveMock(server);
		installMoveMock(server); // installing twice is harmless
		const r = server.routes as unknown as Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: unknown }) => unknown>;
		r['POST /spaces']!({ params: {}, query: {}, body: { key: 'OPS', name: 'Ops', owner: 'acme', repoIds: ['R_web'], template: 'kanban', spaceId: 'sp_ops' } });
		const src = server.st('sp_app');
		const [a, b, c] = src.items;
		const out = r['POST /batch']!({
			params: {},
			query: {},
			body: {
				sid: 'sp_app',
				ops: [
					{ op: 'transfer', itemId: a!.id, toSid: 'sp_ops', repoId: 'R_web' },
					{ op: 'transfer', itemId: b!.id, toSid: 'sp_ops', repoId: 'R_app' },
					{ op: 'field', itemId: c!.id, write: { field: 'points', value: 5 } },
					{ op: 'transfer', itemId: c!.id, toSid: 'sp_app', repoId: 'R_app' }
				]
			}
		}) as { results: { ok: boolean; error?: string }[] };
		expect(out.results.map((x) => x.ok)).toEqual([true, false, true, false]);
		expect(out.results[1]!.error).toMatch(/not linked/);
		expect(out.results[3]!.error).toMatch(/another space/);
		const ops = server.st('sp_ops');
		expect(src.items.some((x) => x.id === a!.id)).toBe(false);
		expect(ops.items).toHaveLength(1);
		expect(ops.items[0]).toMatchObject({ key: 'OPS-1', repo: 'R_web', title: a!.title, sprintId: null });
		expect(src.items.find((x) => x.id === c!.id)!.points).toBe(5);
	});
});
