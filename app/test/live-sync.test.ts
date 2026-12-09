import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type Item, type ItemDetail } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/server';

const server = new MockServer();
vi.mock('../src/lib/api', () => ({ api: createApiClient(createMockFetch(server, { latency: 0 }), { validate: true }) }));
const { refreshItems, MAX_SINGLE_REFETCH } = await import('../src/lib/liveSync');
const { startChangePoll } = await import('../src/lib/changePoll');
const { fetchAllItems, qk } = await import('../src/lib/queries');
const { api } = await import('../src/lib/api');

const sid = 'sp_app';

function fakeCache(items: Item[]) {
	const data = new Map<string, unknown>([[JSON.stringify(qk.items(sid)), items]]);
	const invalidated: string[] = [];
	return {
		invalidated,
		list: () => data.get(JSON.stringify(qk.items(sid))) as Item[],
		detail: (id: string) => data.get(JSON.stringify(qk.item(id))) as ItemDetail | undefined,
		getQueryData: <T>(k: readonly unknown[]) => data.get(JSON.stringify(k)) as T | undefined,
		setQueryData: <T>(k: readonly unknown[], u: T | ((o: T | undefined) => T | undefined)) => {
			const key = JSON.stringify(k);
			data.set(key, typeof u === 'function' ? (u as (o: T | undefined) => T)(data.get(key) as T) : u);
		},
		invalidateQueries: ({ queryKey }: { queryKey: readonly unknown[] }) => void invalidated.push(JSON.stringify(queryKey))
	};
}

describe('refreshItems (REV-13)', () => {
	it('refetches only the hinted items and merges them, keeping list positions', async () => {
		server.reset();
		const items = await fetchAllItems(sid);
		const c = fakeCache(items);
		const target = items[3]!;
		server.githubEdit(target.id, { title: 'Renamed on GitHub' });
		const fetched: string[] = [];
		const r = await refreshItems(c, sid, [target.id, target.id], (s, iid) => {
			fetched.push(iid);
			return api('GET /items/:iid', { params: { iid }, query: { sid: s } });
		});
		expect(r).toBe('merged');
		expect(fetched).toEqual([target.id]);
		expect(c.invalidated).toEqual([]); // no full list refetch
		const merged = c.list().find((x) => x.id === target.id)!;
		expect(merged.title).toBe('Renamed on GitHub');
		expect(merged.position).toBe(target.position);
		expect('body' in merged).toBe(false); // detail-only fields stay out of the list
		expect(c.detail(target.id)?.title).toBe('Renamed on GitHub');
		expect(c.list().length).toBe(items.length);
	});

	it('falls back to a full refetch for many ids, unknown ids and failed reads', async () => {
		server.reset();
		const items = await fetchAllItems(sid);
		const many = fakeCache(items);
		expect(await refreshItems(many, sid, items.slice(0, MAX_SINGLE_REFETCH + 1).map((i) => i.id))).toBe('full');
		expect(many.invalidated).toContain(JSON.stringify(qk.items(sid)));
		const unknown = fakeCache(items);
		expect(await refreshItems(unknown, sid, ['I_new'])).toBe('full');
		const failing = fakeCache(items);
		expect(await refreshItems(failing, sid, [items[0]!.id], async () => Promise.reject(new Error('gone')))).toBe('full');
		expect(await refreshItems(fakeCache(items), sid, [])).toBe('none');
	});
});

describe('change poll (REV-04)', () => {
	afterEach(() => vi.useRealTimers());

	function fakeDoc() {
		let fn: (() => void) | null = null;
		const doc = {
			visibilityState: 'visible' as DocumentVisibilityState,
			addEventListener: (_: string, f: () => void) => void (fn = f),
			removeEventListener: () => void (fn = null),
			fire: (v: DocumentVisibilityState) => {
				doc.visibilityState = v;
				fn?.();
			}
		};
		return doc;
	}

	it('polls every 30 s while visible, passes `now` back as `since`, and pauses while hidden', async () => {
		vi.useFakeTimers();
		const calls: string[] = [];
		const ids: string[][] = [];
		let full = 0;
		const answers = [
			{ ids: ['I_1'], full: false, now: '2026-12-09T10:00:30.000Z' },
			{ ids: [], full: true, now: '2026-12-09T10:01:00.000Z' },
			{ ids: [], full: false, now: '2026-12-09T10:01:30.000Z' }
		];
		const doc = fakeDoc();
		const stop = startChangePoll({
			sid,
			listFetchedAt: () => Date.parse('2026-12-09T10:00:10.000Z'),
			onFull: () => full++,
			onIds: (x) => ids.push(x),
			fetchChanges: async (_s, since) => (calls.push(since), answers.shift()!),
			doc: doc as never
		});
		await vi.advanceTimersByTimeAsync(30_000);
		expect(calls).toEqual(['2026-12-09T10:00:00.000Z']); // list time minus 10 s of clock overlap
		expect(ids).toEqual([['I_1']]);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(calls[1]).toBe('2026-12-09T10:00:30.000Z');
		expect(full).toBe(1);
		doc.visibilityState = 'hidden';
		await vi.advanceTimersByTimeAsync(90_000);
		expect(calls.length).toBe(2);
		doc.fire('visible'); // back to the tab: poll at once
		await vi.advanceTimersByTimeAsync(0);
		expect(calls.length).toBe(3);
		stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(calls.length).toBe(3);
	});

	it('falls back to a full refetch every 60 s when the route fails', async () => {
		vi.useFakeTimers();
		let full = 0;
		const stop = startChangePoll({
			sid,
			listFetchedAt: () => Date.now(),
			onFull: () => full++,
			onIds: () => {},
			fetchChanges: async () => Promise.reject(new Error('404')),
			doc: fakeDoc() as never
		});
		await vi.advanceTimersByTimeAsync(30_000);
		expect(full).toBe(0);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(full).toBe(1);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(full).toBe(2);
		stop();
	});

	it('the mock route reports github.com edits and full changes', async () => {
		server.reset();
		const since = new Date(Date.now() - 1000).toISOString();
		const before = await api('GET /spaces/:sid/changes', { params: { sid }, query: { since } });
		expect(before.ids).toEqual([]);
		server.githubEdit('I_9', { title: 'Edited on github.com' });
		const after = await api('GET /spaces/:sid/changes', { params: { sid }, query: { since } });
		expect(after).toMatchObject({ ids: ['I_9'], full: false });
		server.changesFull = true;
		expect((await api('GET /spaces/:sid/changes', { params: { sid }, query: { since: after.now } })).full).toBe(true);
	});
});
