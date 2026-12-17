// PLATFORM round 4: version, work type, component lead and updatedBy() functions; linkType and hierarchyLevel fields.
import { describe, expect, it } from 'vitest';
import type { Item, SpaceDetail } from '../src/domain';
import { complete, compileQuery, parseQuery, queryNeeds, runQuery, toGitHubSearch, type HistoryEvent, type QueryContext } from '../src/query';

const NOW = new Date('2026-12-09T12:00:00Z');
const space = {
	id: 'sp',
	key: 'APP',
	name: 'App',
	statuses: [],
	priorities: [],
	sprints: [],
	config: {
		workTypes: { mode: 'native', levels: { Epic: 1, Story: 0, Task: 0, Bug: 0, Subtask: -1, Chore: 0, Step: -1 } },
		components: { Mobile: { lead: 'riya-k' }, Web: { lead: 'alex-dev' }, Docs: {} }
	}
} as unknown as SpaceDetail;

const mk = (id: string, p: Partial<Item> & Record<string, unknown> = {}): Item =>
	({ id, key: `APP-${id}`, title: id, type: 'Task', statusId: null, assignees: [], labels: [], milestone: null, parentId: null, state: 'OPEN', position: 0, updatedAt: '2026-12-01T00:00:00Z', ...p }) as Item;

const epic = mk('1', { type: 'Epic' });
const story = mk('2', { type: 'Story', parentId: '1', milestone: 'v1.0', labels: [{ name: 'component:Mobile', color: '000000' }] as Item['labels'] });
const sub = mk('3', { type: 'Step', parentId: '2', milestone: 'v1.1', author: { login: 'sam-ortiz' }, createdAt: '2026-12-04T09:00:00Z' });
const bug = mk('4', { type: 'Bug', milestone: 'v2.0', labels: [{ name: 'component:Web', color: '000000' }] as Item['labels'] });
const items = [epic, story, sub, bug];

const versions: QueryContext['versions'] = [
	{ title: 'v1.0', state: 'closed', dueOn: '2026-10-01', spaceKey: 'APP' },
	{ title: 'v1.1', state: 'closed', dueOn: '2026-11-15', spaceKey: 'APP' },
	{ title: 'v2.0', state: 'open', dueOn: '2027-01-20', spaceKey: 'APP' },
	{ title: 'v3.0', state: 'open', dueOn: '2027-03-01', spaceKey: 'APP' },
	{ title: 'w1', state: 'open', dueOn: '2026-12-20', spaceKey: 'WEB' }
];
const history: Record<string, HistoryEvent[]> = {
	'2': [{ field: 'status', from: 'To Do', to: 'Doing', by: 'alex-dev', at: '2026-12-02T10:00:00Z' }],
	'4': [{ field: 'labels', from: null, to: 'flagged', by: 'alex-dev', at: '2026-11-20T10:00:00Z' }]
};
const ctx: QueryContext = {
	space,
	now: NOW,
	me: 'alex-dev',
	versions,
	itemsById: Object.fromEntries(items.map((i) => [i.id, i])),
	history: (id) => history[id] ?? [],
	linkTypes: (id) => (id === '4' ? ['clones', 'is blocked by'] : [])
};
const ids = (q: string, c: QueryContext = ctx) => runQuery(items, q, c).map((i) => i.id);

describe('version functions', () => {
	it('released and unreleased versions come from the milestone state', () => {
		expect(ids('fixVersion IN releasedVersions()')).toEqual(['2', '3']);
		expect(ids('fixVersion IN unreleasedVersions()')).toEqual(['4']);
		expect(ids('fixVersion IN unreleasedVersions(WEB)')).toEqual([]);
		expect(ids('fixVersion NOT IN releasedVersions()')).toEqual(['4']);
	});
	it('latest released and earliest unreleased go by date', () => {
		expect(ids('fixVersion = latestReleasedVersion()')).toEqual(['3']);
		expect(ids('fixVersion = earliestUnreleasedVersion(APP)')).toEqual(['4']);
		// Across spaces the WEB release is earlier, so nothing in APP matches.
		expect(ids('fixVersion = earliestUnreleasedVersion()')).toEqual([]);
	});
	it('without a version list nothing matches, and other fields refuse the functions', () => {
		expect(ids('fixVersion IN releasedVersions()', { ...ctx, versions: undefined })).toEqual([]);
		const r = compileQuery('status = releasedVersions()', ctx);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.error.message).toBe('releasedVersions() cannot be used with status');
	});
});

describe('work type functions and hierarchyLevel', () => {
	it('standard and subtask work types follow the space levels', () => {
		expect(ids('type IN standardWorkTypes()')).toEqual(['1', '2', '4']);
		expect(ids('type IN subtaskWorkTypes()')).toEqual(['3']);
	});
	it('hierarchyLevel compares and sorts by level', () => {
		expect(ids('hierarchyLevel = -1')).toEqual(['3']);
		expect(ids('hierarchyLevel >= 0 ORDER BY level DESC')).toEqual(['1', '2', '4']);
		expect(ids('level < 1', { ...ctx, space: undefined })).toEqual(['2', '3', '4']); // Step is unknown without the space: level 0
	});
});

describe('componentsLeadByUser()', () => {
	it('defaults to the signed-in person and takes a login', () => {
		expect(ids('component IN componentsLeadByUser()')).toEqual(['4']);
		expect(ids('component IN componentsLeadByUser(riya-k)')).toEqual(['2']);
		expect(ids('component IN componentsLeadByUser(currentUser())')).toEqual(['4']);
		expect(ids('component IN componentsLeadByUser(nobody)')).toEqual([]);
	});
});

describe('updatedBy()', () => {
	it('matches items the person created or changed, within an optional range', () => {
		expect(ids('key IN updatedBy(alex-dev)')).toEqual(['2', '4']);
		expect(ids('issuekey IN updatedBy(currentUser(), 2026-12-01)')).toEqual(['2']);
		expect(ids('key IN updatedBy(alex-dev, -30d, 2026-11-30)')).toEqual(['4']);
		expect(ids('key IN updatedBy(sam-ortiz)')).toEqual(['3']); // created it
		expect(ids('key = APP-1 OR key IN updatedBy(sam-ortiz)')).toEqual(['1', '3']);
		expect(ids('key NOT IN updatedBy(alex-dev)')).toEqual(['1', '3']);
	});
	it('needs the history (search) and a login', () => {
		const board = compileQuery('key IN updatedBy(alex-dev)', { ...ctx, history: undefined });
		expect(!board.ok && board.error.message).toMatch(/needs the item history/);
		const none = compileQuery('key IN updatedBy()', ctx);
		expect(!none.ok && none.error.message).toMatch(/needs a login/);
		const many = parseQuery('key IN updatedBy(a, -1d, 0d, x)');
		expect(!many.ok && many.error.message).toBe('updatedBy() takes at most 3 arguments');
	});
});

describe('issue membership functions', () => {
	const c: QueryContext = {
		...ctx,
		watchers: (id) => (id === '2' ? ['alex-dev'] : []),
		links: (id) => (id === '4' ? ['APP-2'] : [])
	};
	it('watchedWorkItems(), linkedWorkItems() and parentEpic() match their field forms', () => {
		expect(ids('issue IN watchedWorkItems()', c)).toEqual(ids('watcher = currentUser()', c));
		expect(ids('issue NOT IN watchedWorkItems()', c)).toEqual(['1', '3', '4']);
		expect(ids('issue IN linkedWorkItems(APP-2)', c)).toEqual(ids('linked = APP-2', c));
		expect(ids('issue IN linkedWorkItems(APP-3)', c)).toEqual([]);
		expect(ids('issue IN parentEpic(APP-1)')).toEqual(ids('parentEpic = APP-1'));
		expect(ids('issue IN parentEpic(APP-2)')).toEqual([]);
	});
	it('refuse other fields and a missing item key', () => {
		const wrong = compileQuery('status IN watchedWorkItems()', ctx);
		expect(!wrong.ok && wrong.error.message).toBe('watchedWorkItems() cannot be used with status');
		const missing = compileQuery('issue IN linkedWorkItems()', ctx);
		expect(!missing.ok && missing.error.message).toMatch(/needs an item key/);
	});
	it('linkedWorkItems() asks for the links and is offered on key', () => {
		const r = parseQuery('issue IN linkedWorkItems(APP-2)');
		if (!r.ok) throw r.error;
		expect(queryNeeds(r.ast)).toMatchObject({ links: true });
		expect(complete('key = ', 6, {}).map((s) => s.label)).toEqual(
			expect.arrayContaining(['watchedWorkItems()', 'linkedWorkItems()', 'parentEpic()'])
		);
	});
});

describe('lastViewed and workItemHistory()', () => {
	const viewed: Record<string, string> = { '1': '2026-12-08T10:00:00Z', '3': '2026-11-01T10:00:00Z' };
	const c: QueryContext = { ...ctx, lastViewed: (id) => viewed[id] ?? null };
	it('compares and sorts by when the person opened the item', () => {
		expect(ids('lastViewed >= -7d', c)).toEqual(['1']);
		expect(ids('lastViewed < -7d', c)).toEqual(['3']);
		expect(ids('lastViewed IS EMPTY', c)).toEqual(['2', '4']);
		expect(ids('hierarchyLevel >= -1 ORDER BY lastViewed DESC', c)).toEqual(['1', '3', '2', '4']);
		// Without the view history (a board, an older caller) the field matches nothing but stays empty for IS EMPTY.
		expect(ids('lastViewed >= -7d')).toEqual([]);
		expect(ids('lastViewed IS EMPTY')).toEqual(['1', '2', '3', '4']);
	});
	it('workItemHistory() matches the items the person opened', () => {
		expect(ids('issue IN workItemHistory()', c)).toEqual(['1', '3']);
		expect(ids('issue NOT IN workItemHistory()', c)).toEqual(['2', '4']);
		expect(ids('issue IN workItemHistory()', { ...c, me: undefined })).toEqual([]);
		expect(ids('issue IN workItemHistory()', ctx)).toEqual([]);
	});
	it('asks for the view history and is offered in autocomplete', () => {
		const need = (q: string) => {
			const r = parseQuery(q);
			if (!r.ok) throw r.error;
			return queryNeeds(r.ast);
		};
		expect(need('lastViewed >= -7d')).toMatchObject({ views: true });
		expect(need('issue IN workItemHistory()')).toMatchObject({ views: true });
		expect(need('status WAS Done ORDER BY lastViewed')).toMatchObject({ views: true, history: true });
		expect(need('status = Done')).toMatchObject({ views: false });
		expect(complete('key = ', 6, {}).map((s) => s.label)).toContain('workItemHistory()');
		expect(complete('lastv', 5, {}).map((s) => s.label)).toContain('lastViewed');
	});
});

describe('linkType and space', () => {
	it('linkType matches the link kinds, plus parent and child from the hierarchy', () => {
		expect(ids('linkType = clones')).toEqual(['4']);
		expect(ids('linkType IN ("is blocked by", causes)')).toEqual(['4']);
		expect(ids('linkType = child')).toEqual(['1', '2']);
		expect(ids('linkType = parent')).toEqual(['2', '3']);
		expect(ids('linkType IS EMPTY')).toEqual([]);
	});
	it('space matches the key and the space name', () => {
		expect(ids('space = APP AND type = Bug')).toEqual(['4']);
		expect(ids('project = App AND type = Bug')).toEqual(['4']);
		expect(ids('space != APP')).toEqual([]);
	});
});

describe('extra data and GitHub split', () => {
	it('queryNeeds names the data to fetch', () => {
		const need = (q: string) => {
			const r = parseQuery(q);
			if (!r.ok) throw r.error;
			return queryNeeds(r.ast);
		};
		expect(need('key IN updatedBy(a)')).toMatchObject({ history: true, versions: false });
		expect(need('fixVersion = latestReleasedVersion() AND linkType = clones')).toMatchObject({ history: false, versions: true, linkTypes: true });
		expect(need('status WAS Done ORDER BY votes')).toMatchObject({ history: true, votes: true });
	});
	it('the new functions are filtered after the GitHub search', () => {
		const r = parseQuery('type IN standardWorkTypes() AND fixVersion = latestReleasedVersion() AND assignee = currentUser()');
		if (!r.ok) throw r.error;
		const s = toGitHubSearch(r.ast);
		expect(s.postFilter).toBe(true);
		expect(s.q).toContain('assignee:@me');
		expect(s.unmapped).toEqual(['type', 'fixVersion']);
	});
});

describe('autocomplete', () => {
	const labels = (q: string) => complete(q, q.length, { versions: ['v1.0'], types: ['Bug'], components: ['Web'] }).map((s) => s.label);
	it('offers each function on its own field only', () => {
		expect(labels('fixVersion = ')).toEqual(expect.arrayContaining(['v1.0', 'releasedVersions()', 'unreleasedVersions()', 'latestReleasedVersion()', 'earliestUnreleasedVersion()']));
		expect(labels('type = ')).toEqual(expect.arrayContaining(['Bug', 'standardWorkTypes()', 'subtaskWorkTypes()']));
		expect(labels('component = ')).toContain('componentsLeadByUser()');
		expect(labels('key = ')).toContain('updatedBy()');
		expect(labels('status = ')).not.toContain('releasedVersions()');
	});
	it('offers the new fields and their values', () => {
		expect(labels('link')).toContain('linkType');
		expect(labels('hier')).toContain('hierarchyLevel');
		expect(labels('linkType = ')).toEqual(expect.arrayContaining(['clones', 'is blocked by', 'child']));
		expect(labels('hierarchyLevel = ')).toEqual(['1', '0', '-1']);
	});
});
