import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { boardFilterQuery, isBoardFilter, savedFilterHref, sortFilters } from '../src/lib/filters/saved';

const spaces = [{ id: 'sp_app', key: 'APP' }];

describe('saved filters', () => {
	it('board filters keep only filter params and open the board', () => {
		const q = boardFilterQuery(new URLSearchParams('a=me&item=12&type=Bug&sort=-updated'));
		expect(q).toBe('?a=me&type=Bug');
		expect(isBoardFilter({ query: q })).toBe(true);
		expect(savedFilterHref({ query: q, spaceId: 'sp_app' }, spaces)).toBe('/s/APP/board?a=me&type=Bug');
		expect(savedFilterHref({ query: q, spaceId: 'sp_app' }, spaces, 'list')).toBe('/s/APP/list?a=me&type=Bug');
		expect(boardFilterQuery(new URLSearchParams('item=3'))).toBe('');
	});

	it('search filters open the query mode of the search page', () => {
		expect(savedFilterHref({ query: 'type = Bug', spaceId: null }, spaces)).toBe('/search?mode=query&q=type%20%3D%20Bug');
	});

	it('starred first, then by name', () => {
		const out = sortFilters([
			{ name: 'b', starred: false },
			{ name: 'c', starred: true },
			{ name: 'a', starred: false }
		]);
		expect(out.map((f) => f.name)).toEqual(['c', 'a', 'b']);
	});

	it('mock: create, star, rename (unique names), delete', async () => {
		const api = createApiClient(createMockFetch(new MockServer(), { latency: 0 }), { validate: true });
		const made = await api('POST /filters', { body: { name: 'Mine', query: 'assignee = currentUser()', spaceId: null } });
		expect(made.starred).toBe(true);
		await expect(api('POST /filters', { body: { name: 'mine', query: 'x = y', spaceId: null } })).rejects.toMatchObject({ status: 409 });
		expect((await api('PATCH /filters', { body: { id: made.id, starred: false, name: 'Mine 2' } })).name).toBe('Mine 2');
		await api('DELETE /filters', { body: { id: made.id } });
		expect((await api('GET /filters')).filters.some((f) => f.id === made.id)).toBe(false);
	});

	it('mock search runs the query language and reports positions', async () => {
		const api = createApiClient(createMockFetch(new MockServer(), { latency: 0 }), { validate: true });
		const bugs = await api('GET /search', { query: { q: 'type = Bug ORDER BY key ASC' } });
		expect(bugs.results.length).toBeGreaterThan(0);
		expect(bugs.results.every((r) => r.item.type === 'Bug')).toBe(true);
		await expect(api('GET /search', { query: { q: 'status = Nope' } })).rejects.toMatchObject({ status: 400, code: 'invalid_query' });
	});
});
