import { afterEach, describe, expect, it } from 'vitest';
import { finishWrite, keepPending, resetPendingWrites, startWrite, writing } from '../src/lib/pendingWrites';
import { optimisticItem, type CacheLike } from '../src/lib/optimistic';

type It = { id: string; status: string };
function cache(items: It[]): CacheLike & { data: It[] } {
	const c = {
		data: items,
		getQueryData: () => c.data as never,
		setQueryData: (_k: readonly unknown[], u: unknown) => {
			c.data = (typeof u === 'function' ? (u as (o: It[]) => It[])(c.data) : u) as It[];
		}
	};
	return c;
}
const deferred = <T>() => {
	let resolve!: (v: T) => void;
	const p = new Promise<T>((r) => (resolve = r));
	return { p, resolve };
};

afterEach(() => resetPendingWrites());

describe('pending writes (card bounced back after two quick moves, found in use)', () => {
	it('only the newest change to an item is reported as newest', () => {
		const a = startWrite('A');
		const b = startWrite('A');
		expect(writing('A')).toBe(true);
		expect(finishWrite('A', a).newest).toBe(false);
		expect(writing('A')).toBe(true);
		expect(finishWrite('A', b).newest).toBe(true);
		expect(writing('A')).toBe(false);
	});

	it('an older reply arriving after a newer change does not overwrite it; the newest reply settles the item', async () => {
		const c = cache([{ id: 'A', status: 'todo' }]);
		const applied: string[] = [];
		const first = deferred<It>();
		const second = deferred<It>();
		const p1 = optimisticItem<It, It>(c, ['k'], 'A', (x) => ({ ...x, status: 'progress' }), () => first.p, { onSuccess: (r) => (applied.push(r.status), (c.data = [r])) });
		await Promise.resolve();
		const p2 = optimisticItem<It, It>(c, ['k'], 'A', (x) => ({ ...x, status: 'todo' }), () => second.p, { onSuccess: (r) => (applied.push(r.status), (c.data = [r])) });
		await Promise.resolve();
		expect(c.data[0]!.status).toBe('todo');
		first.resolve({ id: 'A', status: 'progress' });
		await p1;
		expect(c.data[0]!.status).toBe('todo'); // the stale reply is not applied
		second.resolve({ id: 'A', status: 'todo' });
		await p2;
		expect(applied).toEqual(['todo']);
		expect(c.data[0]!.status).toBe('todo');
	});

	it('list snapshots keep the local copy of items with a change in flight', () => {
		const t = startWrite('A');
		const local = [{ id: 'A', status: 'todo' }, { id: 'B', status: 'done' }];
		const server = [{ id: 'A', status: 'progress' }, { id: 'B', status: 'todo' }];
		expect(keepPending(server, local)).toEqual([{ id: 'A', status: 'todo' }, { id: 'B', status: 'todo' }]);
		finishWrite('A', t);
		expect(keepPending(server, local)).toEqual(server);
	});
});
