import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type Item } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/server';

const server = new MockServer();
vi.mock('../src/lib/api', () => ({ api: createApiClient(createMockFetch(server, { latency: 0 })) }));
const { runBatch } = await import('../src/lib/batch');
const { replaceItem } = await import('../src/lib/queries');

describe('runBatch', () => {
	it('chunks ops, reports progress and waits when told retryAfter', async () => {
		server.reset();
		server.batchCalls = 0;
		const ids = server.spaces.get('sp_app')!.items.slice(0, 25).map((i) => i.id);
		const waits: number[] = [];
		const seen: number[] = [];
		const r = await runBatch('sp_app', ids.map((id) => ({ op: 'field', itemId: id, write: { field: 'points', value: 3 } })), (p) => seen.push(p.done), {
			sleep: async (ms) => void waits.push(ms)
		});
		expect(r.failed).toBe(0);
		expect(server.batchCalls).toBe(3);
		expect(seen.at(-1)).toBe(25);
		expect(waits).toEqual([]); // the third call is the last one, so its retryAfter is not waited on
		expect(server.spaces.get('sp_app')!.items.slice(0, 25).every((i) => i.points === 3)).toBe(true);
	});

	it('re-sends rate-limited ops after the pause', async () => {
		server.reset();
		const orig = server.routes['POST /batch']!;
		let call = 0;
		server.routes['POST /batch'] = (input) => {
			call++;
			if (call === 1) return { results: input.body.ops.map(() => ({ ok: false, error: 'rate_limited' })), retryAfter: 2 };
			return orig(input);
		};
		const waits: number[] = [];
		const r = await runBatch('sp_app', [{ op: 'field', itemId: 'I_9', write: { field: 'points', value: 13 } }], () => {}, { sleep: async (ms) => void waits.push(ms) });
		server.routes['POST /batch'] = orig;
		expect(r.failed).toBe(0);
		expect(waits).toEqual([2000]);
		expect(server.spaces.get('sp_app')!.items.find((i) => i.id === 'I_9')!.points).toBe(13);
	});

	it('counts permanent failures', async () => {
		server.reset();
		const r = await runBatch('sp_app', [{ op: 'field', itemId: 'missing', write: { field: 'points', value: 1 } }], () => {}, { sleep: async () => {} });
		expect(r.failed).toBe(1);
	});
});

describe('replaceItem keeps the list position when a response has position -1', () => {
	const a = { id: 'a', position: 10 } as Item;
	const b = { id: 'b', position: 20 } as Item;
	it('existing item', () => {
		const out = replaceItem([a, b], { ...a, title: 'x', position: -1 } as Item)!;
		expect(out[0]).toMatchObject({ id: 'a', title: 'x', position: 10 });
	});
	it('new item goes last', () => {
		const out = replaceItem([a, b], { id: 'c', position: -1 } as Item)!;
		expect(out[2]!.position).toBe(21);
	});
});
