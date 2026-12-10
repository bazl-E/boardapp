// Wave 5 batch E: navigation helpers (recent by day, search suggestions, stars, tabs, default filters, For you tabs,
// space attachments) and the mock routes behind them.
import { describe, expect, it } from 'vitest';
import { compileQuery, createApiClient, type Item, type SpaceAttachment, type Star } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { seedConfig } from '../src/lib/mock/seed';
import { installNavMock } from '../src/lib/shell/mock-nav';
import { installAttachmentMock } from '../src/lib/attachments/mock';
import { groupRecentByDay, itemHref, matchLoaded, mergeSuggestions } from '../src/lib/shell/navMenus';
import { isStarred, starGroups } from '../src/lib/shell/starList';
import { spaceTint } from '../src/lib/shell/spaceColor';
import { availableTabs, cleanLabels, defaultTab, tabLabel, visibleTabs } from '../src/lib/settings/tabs';
import { DEFAULT_FILTERS, defaultFilters } from '../src/lib/filters/defaults';
import { ASSIGNED_Q, forYouTab, WATCHING_Q, WORKED_ON_Q } from '../src/lib/foryou/tabs';
import { itemPath, spaceAttachmentRows } from '../src/lib/attachments/spaceList';

const view = (key: string, at: string) => ({ key, spaceKey: 'APP', href: `/browse/${key}`, at });

describe('Recent menu: grouped by local day', () => {
	it('splits into Today, Yesterday and Earlier, newest first, and drops empty groups', () => {
		const now = new Date(2026, 11, 10, 15, 0);
		const g = groupRecentByDay(
			[view('APP-1', new Date(2026, 11, 10, 9).toISOString()), view('APP-2', new Date(2026, 11, 9, 23).toISOString()), view('APP-3', new Date(2026, 11, 10, 14).toISOString()), view('APP-4', new Date(2026, 10, 2).toISOString())],
			now
		);
		expect(g.map((x) => x.group)).toEqual(['Today', 'Yesterday', 'Earlier']);
		expect(g[0]!.items.map((x) => x.key)).toEqual(['APP-3', 'APP-1']);
		expect(groupRecentByDay([view('APP-1', new Date(2026, 11, 10, 1).toISOString())], now).map((x) => x.group)).toEqual(['Today']);
		expect(groupRecentByDay([], now)).toEqual([]);
	});
});

describe('search dropdown suggestions', () => {
	const it1 = { key: 'APP-12', title: 'Fix login redirect', type: 'Bug', state: 'OPEN' as const, updatedAt: '2026-12-01T00:00:00Z' };
	const it2 = { key: 'APP-1', title: 'Sign-in and accounts', type: 'Epic', state: 'OPEN' as const, updatedAt: '2026-12-05T00:00:00Z' };
	const it3 = { key: 'APP-120', title: 'Login page copy', type: 'Task', state: 'CLOSED' as const, updatedAt: '2026-12-02T00:00:00Z' };
	const spaces = [{ spaceKey: 'APP', items: [it1, it2, it3] }];

	it('an exact key first, then keys that start with the text, then titles with every word', () => {
		expect(matchLoaded(spaces, 'app-12').map((s) => s.key)).toEqual(['APP-12', 'APP-120']);
		expect(matchLoaded(spaces, 'login').map((s) => s.key)).toEqual(['APP-120', 'APP-12']);
		expect(matchLoaded(spaces, 'fix redirect').map((s) => s.key)).toEqual(['APP-12']);
		expect(matchLoaded(spaces, '   ')).toEqual([]);
		expect(matchLoaded(spaces, 'login')[0]).toMatchObject({ closed: true, href: '/s/APP/item/120' });
	});
	it('server results come after the loaded ones without repeats', () => {
		const a = matchLoaded(spaces, 'login');
		const more = [{ key: 'APP-12', title: 'x', spaceKey: 'APP', href: '' }, { key: 'APP-77', title: 'Login audit', spaceKey: 'APP', href: '' }];
		expect(mergeSuggestions(a, more).map((s) => s.key)).toEqual(['APP-120', 'APP-12', 'APP-77']);
		expect(mergeSuggestions(a, more, 2)).toHaveLength(2);
	});
	it('item links keep the repository part of the key', () => {
		expect(itemHref('APP', 'APP-web-4')).toBe('/s/APP/item/web-4');
		expect(itemPath('APP', 'APP-4')).toBe('/s/APP/item/4');
	});
});

describe('stars and space colour', () => {
	const star = (kind: Star['kind'], targetId: string, title: string, createdAt: string): Star => ({ kind, targetId, spaceId: 's', key: kind === 'item' ? title : null, title, createdAt });
	it('groups spaces by name and items newest first; isStarred matches kind and id', () => {
		const list = [star('item', 'I_1', 'APP-1', '2026-12-01'), star('space', 's2', 'Web', '2026-12-02'), star('space', 's1', 'Api', '2026-12-03'), star('item', 'I_2', 'APP-2', '2026-12-04')];
		const g = starGroups(list);
		expect(g.spaces.map((s) => s.title)).toEqual(['Api', 'Web']);
		expect(g.items.map((s) => s.key)).toEqual(['APP-2', 'APP-1']);
		expect(isStarred(list, 'item', 'I_1')).toBe(true);
		expect(isStarred(list, 'space', 'I_1')).toBe(false);
		expect(isStarred(list, 'item', undefined)).toBe(false);
	});
	it('tints only known colours', () => {
		expect(spaceTint('teal')).toContain('teal 30%');
		expect(spaceTint('url(x)')).toBeUndefined();
		expect(spaceTint(undefined)).toBeUndefined();
	});
});

describe('space tabs: optional tabs, default tab and names', () => {
	it('Archived items and Attachments show only once added, and can be hidden like the rest', () => {
		expect(availableTabs(seedConfig())).not.toContain('archived');
		const cfg = { ...seedConfig(), tabs: { order: [], hidden: [], added: ['archived', 'attachments'] } };
		expect(visibleTabs(cfg)).toEqual(['summary', 'backlog', 'board', 'list', 'releases', 'components', 'archived', 'attachments']);
		expect(visibleTabs({ ...cfg, tabs: { ...cfg.tabs, hidden: ['archived'] } })).not.toContain('archived');
	});
	it('the default tab must be visible, else the board', () => {
		const cfg = { ...seedConfig(), tabs: { order: [], hidden: [], default: 'list' } };
		expect(defaultTab(cfg)).toBe('list');
		expect(defaultTab({ ...cfg, tabs: { ...cfg.tabs, hidden: ['list'] } })).toBe('board');
		expect(defaultTab({ ...cfg, tabs: { ...cfg.tabs, default: 'archived' } })).toBe('board');
		expect(defaultTab({ ...cfg, tabs: { ...cfg.tabs, default: 'nope' } })).toBe('board');
		expect(defaultTab(undefined)).toBe('board');
	});
	it('renamed tabs use their own name; only real changes are saved', () => {
		const cfg = { ...seedConfig(), tabs: { order: [], hidden: [], labels: { list: 'Everything' } } };
		expect(tabLabel(cfg, 'list')).toBe('Everything');
		expect(tabLabel(cfg, 'releases')).toBe('Releases');
		expect(cleanLabels({ list: ' Everything ', releases: 'Releases', backlog: '', bogus: 'x', board: tabLabel(cfg, 'board') }, cfg)).toEqual({ list: 'Everything' });
		expect(cleanLabels({ list: 'x'.repeat(40) }, cfg).list).toHaveLength(30);
	});
});

describe('default filters and For you tabs', () => {
	it('every built-in query parses', () => {
		for (const f of defaultFilters(['APP-1'])) expect(compileQuery(f.query).ok, f.name).toBe(true);
		for (const q of [WORKED_ON_Q, ASSIGNED_Q, WATCHING_Q]) expect(compileQuery(q).ok, q).toBe(true);
	});
	it('"Viewed recently" uses the recent keys and is left out without any', () => {
		expect(defaultFilters(['APP-1', 'APP-2']).find((f) => f.id === 'viewed')!.query).toBe('key IN ("APP-1", "APP-2")');
		expect(defaultFilters([]).map((f) => f.id)).not.toContain('viewed');
		expect(DEFAULT_FILTERS.map((f) => f.name)).toContain('Reported by me');
	});
	it('the tab comes from ?tab=, Worked on by default', () => {
		expect(forYouTab('starred')).toBe('starred');
		expect(forYouTab('nope')).toBe('worked');
		expect(forYouTab(null)).toBe('worked');
	});
});

describe('Attachments tab rows', () => {
	const att = (name: string, repo: string, number: number, kind: SpaceAttachment['kind'] = 'file'): SpaceAttachment => ({ id: name, name, size: 1, type: 'x', kind, url: '', githubUrl: '', markdown: '', repo, number });
	const items = [{ id: 'I_4', key: 'APP-4', title: 'Cards', repoName: 'acme/web', number: 4 }] as Pick<Item, 'id' | 'key' | 'title' | 'repoName' | 'number'>[];
	it('joins to loaded items by repo and number, filters by kind and text', () => {
		const list = [att('a.png', 'acme/web', 4, 'image'), att('b.pdf', 'acme/web', 9), att('c.txt', 'ACME/web', 4)];
		const rows = spaceAttachmentRows(list, items);
		expect(rows.map((r) => r.a.name)).toEqual(['b.pdf', 'a.png', 'c.txt']);
		expect(rows.find((r) => r.a.name === 'c.txt')!.item?.key).toBe('APP-4');
		expect(rows.find((r) => r.a.name === 'b.pdf')!.item).toBeNull();
		expect(spaceAttachmentRows(list, items, 'image').map((r) => r.a.name)).toEqual(['a.png']);
		expect(spaceAttachmentRows(list, items, 'all', 'cards').map((r) => r.a.name)).toEqual(['a.png', 'c.txt']);
	});
});

describe('mock routes: stars, filter sharing, space attachments', () => {
	function setup() {
		const server = new MockServer();
		installAttachmentMock(server);
		installNavMock(server);
		return { server, api: createApiClient(createMockFetch(server, { latency: 0 }), { validate: true }) };
	}
	it('stars survive the snapshot and refuse an unknown space', async () => {
		const { server, api } = setup();
		await api('PUT /me/stars', { body: { kind: 'item', targetId: 'I_3', spaceId: 'sp_app', key: 'APP-3', title: 'x' } });
		await api('PUT /me/stars', { body: { kind: 'space', targetId: 'sp_app', spaceId: 'sp_app', title: 'App' } });
		const copy = new MockServer();
		installNavMock(copy);
		copy.restore(server.snapshot());
		const api2 = createApiClient(createMockFetch(copy, { latency: 0 }), { validate: true });
		expect((await api2('GET /me/stars')).stars).toHaveLength(2);
		await api2('DELETE /me/stars', { body: { kind: 'item', targetId: 'I_3' } });
		expect((await api2('GET /me/stars')).stars.map((s) => s.kind)).toEqual(['space']);
		await expect(api('PUT /me/stars', { body: { kind: 'space', targetId: 'x', spaceId: 'x' } })).rejects.toMatchObject({ status: 404 });
	});
	it('filters carry description and share lists; a viewer cannot change a shared filter', async () => {
		const { server, api } = setup();
		const made = await api('POST /filters', { body: { name: 'Mine', query: 'type = Bug', spaceId: null, description: 'Weekly', viewers: ['riya-k'], editors: ['sam-ortiz', 'riya-k'] } });
		expect(made).toMatchObject({ description: 'Weekly', access: 'owner', viewers: [], editors: ['sam-ortiz', 'riya-k'] });
		server.filters.push({ id: 'F_other', name: 'Team', query: 'x', spaceId: null, starred: false, owner: 'riya-k' } as MockServer['filters'][number]);
		const all = await api('GET /filters');
		expect(all.filters.find((f) => f.id === 'F_other')).toMatchObject({ access: 'view', owner: 'riya-k' });
		await expect(api('PATCH /filters', { body: { id: 'F_other', name: 'Nope' } })).rejects.toMatchObject({ status: 403 });
	});
	it('lists every attachment of the space with its repo and number', async () => {
		const { server, api } = setup();
		(server as unknown as { attachments: { add(id: string, n: string, s: number): unknown } }).attachments.add('I_4', 'shot.png', 10);
		const r = await api('GET /spaces/:sid/attachments', { params: { sid: 'sp_app' } });
		expect(r.attachments).toEqual([expect.objectContaining({ name: 'shot.png', number: 4 })]);
	});
});
