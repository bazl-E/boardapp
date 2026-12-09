import { describe, expect, it } from 'vitest';
import { buildPath, createApiClient, routes } from '../src/api';

describe('api contract', () => {
	it('has all 67 routes plus the feature worker additions', () => {
		// 67 from architecture.md, plus GET items/by-number, GET /push/vapid-key, GET changes (REV-04) and the 4 attachment routes.
		// At least these 76 (+ DELETE /comments/:cid/reactions); feature rounds add more, the worker's handler test checks each.
		expect(Object.keys(routes).length).toBeGreaterThanOrEqual(76);
		expect(routes).toHaveProperty(['GET /push/vapid-key']);
		expect(routes).toHaveProperty(['GET /spaces/:sid/changes']);
		expect(routes['GET /spaces/:sid/changes'].query.safeParse({ since: 'yesterday' }).success).toBe(false);
	});

	it('builds paths', () => {
		expect(buildPath('/spaces/:sid/sprints/:spid', { sid: 'a b', spid: 'x' })).toBe('/spaces/a%20b/sprints/x');
	});

	it('client sends X-Boardapp on mutations and parses errors', async () => {
		const calls: { url: string; init: RequestInit }[] = [];
		const fake = (async (url: string, init: RequestInit) => {
			calls.push({ url, init });
			if (init.method === 'GET') return new Response(JSON.stringify({ items: [], cursor: null }), { status: 200 });
			return new Response(JSON.stringify({ error: { code: 'not_implemented', message: 'nope' } }), { status: 501 });
		}) as unknown as typeof fetch;
		const api = createApiClient(fake);
		await api('GET /spaces/:sid/items', { params: { sid: 's1' }, query: { cursor: 'c' } });
		expect(calls[0]!.url).toBe('/api/spaces/s1/items?cursor=c');
		expect((calls[0]!.init.headers as Record<string, string>)['x-boardapp']).toBeUndefined();
		await expect(api('POST /auth/logout')).rejects.toMatchObject({ status: 501, code: 'not_implemented' });
		expect((calls[1]!.init.headers as Record<string, string>)['x-boardapp']).toBe('1');
		expect(calls[1]!.init.credentials).toBe('include');
	});
});
