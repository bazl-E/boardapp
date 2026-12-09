import { describe, expect, it } from 'vitest';
import type { Item, SpaceDetail } from '../src/domain';
import {
	complete,
	compileQuery,
	formatQueryError,
	parse,
	parseQuery,
	runQuery,
	toGitHubSearch,
	type QueryContext
} from '../src/query';

const NOW = new Date('2026-12-09T12:00:00Z'); // Wednesday

const space = {
	id: 'sp',
	name: 'Mobile app',
	key: 'APP',
	statuses: [
		{ id: 's1', name: 'To Do', color: 'GRAY', category: 'todo' },
		{ id: 's2', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
		{ id: 's3', name: 'Done', color: 'GREEN', category: 'done' }
	],
	priorities: [
		{ id: 'p1', name: 'Highest', color: 'RED' },
		{ id: 'p2', name: 'High', color: 'ORANGE' },
		{ id: 'p3', name: 'Medium', color: 'YELLOW' },
		{ id: 'p4', name: 'Low', color: 'GREEN' }
	],
	sprints: [
		{ id: 'it0', title: 'Sprint 0', startDate: '2026-11-11', duration: 14, state: 'closed' },
		{ id: 'it1', title: 'Sprint 1', startDate: '2026-11-25', duration: 14, state: 'active' },
		{ id: 'it2', title: 'Sprint 2', startDate: '2026-12-09', duration: 14, state: 'future' }
	]
} as unknown as SpaceDetail;

let n = 0;
const mk = (p: Partial<Item> & Record<string, unknown>): Item =>
	({
		id: `I${++n}`,
		projectItemId: `PI${n}`,
		repo: 'R1',
		repoName: 'o/web',
		number: n,
		key: `APP-${n}`,
		title: `Item ${n}`,
		type: 'Task',
		statusId: 's1',
		priorityId: null,
		sprintId: null,
		points: null,
		dueDate: null,
		assignees: [],
		labels: [],
		milestone: null,
		parentId: null,
		subIssues: { total: 0, completed: 0 },
		flagged: false,
		state: 'OPEN',
		stateReason: null,
		position: 100 - n,
		updatedAt: '2026-12-01T00:00:00Z',
		...p
	}) as Item;

const epic = mk({ title: 'Login epic', type: 'Epic', statusId: 's2', priorityId: 'p2' });
const a = mk({
	title: 'Login page',
	type: 'Story',
	assignees: [{ login: 'ann' }],
	priorityId: 'p1',
	sprintId: 'it1',
	points: 5,
	labels: [{ name: 'component:Auth', color: 'fff' }, { name: 'ui', color: 'fff' }],
	parentId: epic.id,
	dueDate: '2026-12-08',
	createdAt: '2026-11-20T10:00:00Z',
	author: { login: 'bob' }
});
const b = mk({
	title: 'Crash on start',
	type: 'Bug',
	assignees: [{ login: 'Bob' }],
	priorityId: 'p2',
	sprintId: 'it2',
	points: 3,
	labels: [{ name: 'flagged', color: 'f00' }],
	milestone: 'v1.0',
	dueDate: '2026-12-13',
	updatedAt: '2026-12-09T08:00:00Z',
	createdAt: '2026-12-08T10:00:00Z'
});
const c = mk({ title: 'Docs', statusId: 's3', state: 'CLOSED', stateReason: 'NOT_PLANNED', sprintId: 'it0' });
const items = [epic, a, b, c];
const ctx: QueryContext = {
	me: 'bob',
	now: NOW,
	space,
	itemsById: new Map(items.map((i) => [i.id, i])),
	watchers: (id) => (id === c.id ? ['ann'] : []),
	texts: (it) => (it.id === b.id ? 'stack trace in the description' : ''),
	teams: { mobile: ['ann'] }
};
const ids = (q: string, c2: QueryContext = ctx) => runQuery(items, q, c2).map((i) => i.title);
const err = (q: string) => {
	const r = compileQuery(q, ctx);
	if (r.ok) throw new Error('expected an error for ' + q);
	return r.error;
};

describe('query parser', () => {
	it('NOT binds tighter than AND, AND tighter than OR', () => {
		const ast = parse('NOT type = Bug AND status = Done OR priority = High');
		expect(ast.where?.type).toBe('or');
		const w = ast.where as Extract<NonNullable<typeof ast.where>, { type: 'or' }>;
		expect(w.left.type).toBe('and');
		expect((w.left as { left: { type: string } }).left.type).toBe('not');
	});
	it('parentheses override precedence', () => {
		const ast = parse('type = Bug AND (status = Done OR priority = High)');
		expect(ast.where?.type).toBe('and');
	});
	it('keywords and fields are case-insensitive, aliases resolve', () => {
		const ast = parse('IssueType = bug and Points > 2 order by Rank desc');
		expect(ast.where?.type).toBe('and');
		expect(ast.orderBy).toEqual([expect.objectContaining({ dir: 'desc', field: expect.objectContaining({ name: 'rank' }) })]);
	});
	it('lists, NOT IN, IS EMPTY, IS NOT NULL', () => {
		const ast = parse('status NOT IN ("To Do", Done) AND assignee IS NOT NULL AND labels is empty');
		expect(JSON.stringify(ast)).toContain('"negated":true');
		expect(ast.where?.type).toBe('and');
	});
	it('functions, relative dates and ISO dates', () => {
		const ast = parse('assignee = currentUser() AND updated >= -7d AND created < 2026-12-01 AND due <= startOfWeek(1w)');
		const s = JSON.stringify(ast);
		expect(s).toContain('"name":"currentUser"');
		expect(s).toContain('"token":"rel"');
		expect(s).toContain('"token":"date"');
		expect(s).toContain('"name":"startOfWeek"');
	});
	it('ORDER BY with several terms and no WHERE', () => {
		const ast = parse('ORDER BY priority DESC, created');
		expect(ast.where).toBeNull();
		expect(ast.orderBy.map((o) => [o.field.name, o.dir])).toEqual([
			['priority', 'desc'],
			['created', 'asc']
		]);
	});
	it('IN accepts a function without parentheses', () => {
		expect(parseQuery('sprint IN openSprints()').ok).toBe(true);
	});
	it('empty query matches everything', () => {
		expect(ids('')).toHaveLength(4);
	});
	it('records source positions', () => {
		const ast = parse('type = Bug');
		expect(ast.where).toMatchObject({ start: 0, end: 10 });
	});
});

describe('query evaluation', () => {
	it('keeps the old matcher queries working', () => {
		expect(ids('type = Bug AND priority in (High, Highest)')).toEqual(['Crash on start']);
		expect(ids('assignee = currentUser()')).toEqual(['Crash on start']);
	});
	it('status by name or id, statusCategory', () => {
		expect(ids('status = "in progress"')).toEqual(['Login epic']);
		expect(ids('status = s3')).toEqual(['Docs']);
		expect(ids('statusCategory = "To Do"')).toEqual(['Login page', 'Crash on start']);
		expect(ids('statusCategory != done')).toHaveLength(3);
	});
	it('!= and NOT IN exclude empty values', () => {
		expect(ids('priority != High')).toEqual(['Login page']);
		expect(ids('assignee NOT IN (ann)')).toEqual(['Crash on start']);
	});
	it('IS EMPTY and IS NOT EMPTY', () => {
		expect(ids('assignee IS EMPTY')).toEqual(['Login epic', 'Docs']);
		expect(ids('storyPoints is not empty')).toEqual(['Login page', 'Crash on start']);
		expect(ids('priority = EMPTY')).toEqual(['Docs']);
	});
	it('sprint functions', () => {
		expect(ids('sprint in openSprints()')).toEqual(['Login page']);
		expect(ids('sprint IN (futureSprints(), closedSprints())')).toEqual(['Crash on start', 'Docs']);
		expect(ids('sprint = "Sprint 2"')).toEqual(['Crash on start']);
	});
	it('labels, component, fixVersion, flagged', () => {
		expect(ids('labels = UI')).toEqual(['Login page']);
		expect(ids('component = auth')).toEqual(['Login page']);
		expect(ids('fixVersion = "v1.0"')).toEqual(['Crash on start']);
		expect(ids('flagged = true')).toEqual(['Crash on start']);
		expect(ids('flagged = no')).toHaveLength(3);
	});
	it('parent by id, key or title', () => {
		expect(ids(`parent = ${epic.key}`)).toEqual(['Login page']);
		expect(ids(`epic = "Login epic"`)).toEqual(['Login page']);
		expect(ids(`parent = ${epic.id}`)).toEqual(['Login page']);
	});
	it('text and summary contain all words', () => {
		expect(ids('text ~ "stack trace"')).toEqual(['Crash on start']);
		expect(ids('summary ~ login')).toEqual(['Login epic', 'Login page']);
		expect(ids('summary !~ login')).toEqual(['Crash on start', 'Docs']);
		expect(ids(`text ~ ${a.key}`)).toEqual(['Login page']);
	});
	it('dates: relative, whole days and functions', () => {
		expect(ids('updated >= -1d')).toEqual(['Crash on start']);
		expect(ids('due < 2026-12-09')).toEqual(['Login page']);
		expect(ids('due = 2026-12-13')).toEqual(['Crash on start']);
		expect(ids('due > 2026-12-08')).toEqual(['Crash on start']);
		expect(ids('created >= startOfWeek()')).toEqual(['Crash on start']);
		expect(ids('created < startOfDay(-14d)')).toEqual(['Login page']);
		expect(ids('due <= endOfWeek()')).toEqual(['Login page', 'Crash on start']);
		expect(ids('created IS EMPTY')).toEqual(['Login epic', 'Docs']);
	});
	it('numbers', () => {
		expect(ids('points >= 4')).toEqual(['Login page']);
		expect(ids('storyPoints in (3, 5)')).toEqual(['Login page', 'Crash on start']);
	});
	it('resolution, reporter, watcher, membersOf, space, key', () => {
		expect(ids(`resolution = "won't do"`)).toEqual(['Docs']);
		expect(ids('resolution IS EMPTY')).toHaveLength(3);
		expect(ids('reporter = currentUser()')).toEqual(['Login page']);
		expect(ids('watcher = ann')).toEqual(['Docs']);
		expect(ids('assignee in membersOf(mobile)')).toEqual(['Login page']);
		expect(ids('space = APP')).toHaveLength(4);
		expect(ids(`key = ${b.key.toLowerCase()}`)).toEqual(['Crash on start']);
	});
	it('NOT and OR', () => {
		expect(ids('NOT type = Task')).toEqual(['Login epic', 'Login page', 'Crash on start']);
		expect(ids('type = Bug OR type = Epic')).toEqual(['Login epic', 'Crash on start']);
		expect(ids('NOT (type = Bug OR type = Epic) AND status != Done')).toEqual(['Login page']);
	});
	it('ORDER BY priority, then nulls last', () => {
		expect(ids('ORDER BY priority DESC')).toEqual(['Login page', 'Login epic', 'Crash on start', 'Docs']);
		expect(ids('ORDER BY points ASC')).toEqual(['Crash on start', 'Login page', 'Login epic', 'Docs']);
		expect(ids('order by rank')).toEqual(['Docs', 'Crash on start', 'Login page', 'Login epic']);
		expect(ids('ORDER BY due DESC, summary')).toEqual(['Crash on start', 'Login page', 'Docs', 'Login epic']);
	});
	it('compileQuery returns orderBy and a null comparator without ORDER BY', () => {
		const r = compileQuery('type = Bug', ctx);
		expect(r.ok && r.compare).toBe(null);
		const r2 = compileQuery('ORDER BY created DESC', ctx);
		expect(r2.ok && r2.orderBy).toEqual([{ field: 'created', dir: 'desc' }]);
	});
	it('works without a space (ids only, no value checks)', () => {
		expect(ids('status = s2', { now: NOW })).toEqual(['Login epic']);
		expect(ids('status = Whatever', { now: NOW })).toEqual([]);
	});
});

describe('query errors', () => {
	it('unknown field with position', () => {
		const e = err('stauts = Done');
		expect(e.message).toMatch(/Unknown field 'stauts'/);
		expect([e.start, e.end]).toEqual([0, 6]);
	});
	it('unterminated string', () => {
		const e = err('status = "To Do');
		expect(e.message).toMatch(/Unterminated string/);
		expect([e.start, e.end]).toEqual([9, 15]);
	});
	it('missing value', () => {
		const e = err('status = ');
		expect(e.message).toBe("Missing value after '='");
		expect(e.start).toBe(9);
		expect(err('type = AND status = Done').message).toBe("Missing value after '='");
	});
	it('missing closing parenthesis', () => {
		expect(err('(type = Bug').message).toMatch(/Missing closing parenthesis/);
		expect(err('status in (Done, "To Do"').message).toMatch(/Missing closing parenthesis/);
		expect(err('due < startOfDay(-1d').message).toMatch(/Missing closing parenthesis/);
	});
	it('unexpected tokens', () => {
		const e = err('type = Bug status = Done');
		expect(e.message).toMatch(/Unexpected 'status': expected AND, OR or ORDER BY/);
		expect(e.start).toBe(11);
		expect(err('type = Bug)').message).toMatch(/no matching '\('/);
		expect(err('type = Bug $').message).toMatch(/Unexpected character '\$'/);
	});
	it('unknown function', () => {
		const e = err('assignee = me()');
		expect(e.message).toBe("Unknown function 'me()'");
		expect([e.start, e.end]).toEqual([11, 13]);
	});
	it('function in the wrong place', () => {
		expect(err('assignee = openSprints()').message).toMatch(/openSprints\(\) cannot be used with assignee/);
	});
	it('bad operator for a field', () => {
		const e = err('priority ~ high');
		expect(e.message).toMatch(/'~' cannot be used with priority/);
		expect([e.start, e.end]).toEqual([9, 10]);
		expect(err('labels > x').message).toMatch(/'>' cannot be used with labels/);
		expect(err('text = foo').message).toMatch(/'=' cannot be used with text/);
		expect(err('rank = 3').message).toMatch(/ORDER BY/);
	});
	it('unknown status or priority lists the valid names', () => {
		const e = err('type = Bug AND status = Doing');
		expect(e.message).toBe("Unknown status 'Doing'. Statuses: To Do, In Progress, Done");
		expect([e.start, e.end]).toEqual([24, 29]);
		expect(err('priority = Urgent').message).toMatch(/Priorities: Highest, High, Medium, Low/);
	});
	it('bad dates, numbers, booleans', () => {
		expect(err('due < tomorrow').message).toMatch(/Expected a date/);
		expect(err('points > many').message).toMatch(/Expected a number/);
		expect(err('flagged = maybe').message).toMatch(/true or false/);
	});
	it('WAS and CHANGED', () => {
		expect(err('priority WAS High').message).toMatch(/WAS works only on status, assignee and labels/);
		expect(parseQuery('status WAS "In Progress"').ok).toBe(true);
		expect(parseQuery('assignee CHANGED FROM ann TO bob').ok).toBe(true);
		expect(err('status WAS Done').message).toMatch(/needs the item history/);
	});
	it('ORDER BY a field that cannot sort, and missing operator', () => {
		expect(err('ORDER BY text').message).toMatch(/cannot be sorted by text/);
		expect(err('status').message).toMatch(/Expected an operator after status/);
		expect(err('ORDER priority').message).toMatch(/Expected BY/);
	});
	it('formats a two-line caret display', () => {
		const q = 'type = Bug AND status = Doing';
		const out = formatQueryError(q, err(q));
		const [line1, line2] = out.split('\n');
		expect(line1).toBe(q);
		expect(line2).toBe(" ".repeat(24) + "^^^^^ Unknown status 'Doing'. Statuses: To Do, In Progress, Done");
	});
	it('cuts long queries around the error', () => {
		const q = 'summary ~ ' + 'x'.repeat(200) + ' AND stauts = Done';
		const e = err(q);
		const [l1, l2] = formatQueryError(q, e, 40).split('\n');
		expect(l1!.startsWith('...')).toBe(true);
		expect(l1!.slice(l2!.indexOf('^'), l2!.indexOf('^') + 6)).toBe('stauts');
	});
});

describe('query completion', () => {
	const cc = {
		statuses: ['To Do', 'In Progress', 'Done'],
		priorities: ['High', 'Low'],
		people: ['ann', 'bob'],
		labels: ['ui'],
		epics: [{ key: 'APP-1', title: 'Login epic' }]
	};
	it('suggests fields at the start, filtered by the partial word', () => {
		const s = complete('sta', 3, cc);
		expect(s[0]).toMatchObject({ kind: 'field', label: 'status', from: 0, to: 3 });
		expect(s.map((x) => x.label)).toContain('statusCategory');
	});
	it('suggests operators for the field kind', () => {
		const ops = complete('priority ', 9, cc).map((s) => s.label);
		expect(ops).toContain('IN');
		expect(ops).not.toContain('~');
		expect(complete('text ', 5, cc).map((s) => s.label)).toEqual(['~', '!~']);
		expect(complete('status ', 7, cc).map((s) => s.label)).toContain('WAS');
	});
	it('suggests values, quoting names with spaces', () => {
		const s = complete('status = in', 11, cc);
		expect(s[0]).toMatchObject({ kind: 'value', label: 'In Progress', insert: '"In Progress"', from: 9, to: 11 });
	});
	it('suggests values inside a list and inside an open quote', () => {
		expect(complete('priority in (High, ', 19, cc).map((s) => s.label)).toEqual(['High', 'Low']);
		const s = complete('status = "To', 12, cc);
		expect(s[0]).toMatchObject({ label: 'To Do', from: 9 });
	});
	it('offers functions for users, sprints and dates', () => {
		expect(complete('assignee = ', 11, cc)[0]).toMatchObject({ kind: 'function', insert: 'currentUser()' });
		expect(complete('sprint = ', 9, cc).map((s) => s.label)).toContain('openSprints()');
		expect(complete('updated > ', 10, cc).map((s) => s.label)).toContain('-7d');
		expect(complete('parent = ', 9, cc)[0]).toMatchObject({ label: 'APP-1', detail: 'Login epic' });
	});
	it('suggests AND, OR, ORDER BY after a complete clause', () => {
		expect(complete('type = Bug ', 11, cc).map((s) => s.label)).toEqual(['AND', 'OR', 'ORDER BY']);
		expect(complete('assignee = currentUser() ', 25, cc).map((s) => s.label)).toEqual(['AND', 'OR', 'ORDER BY']);
		expect(complete('status in (Done) a', 18, cc).map((s) => s.label)).toEqual(['AND']);
	});
	it('ORDER BY fields and directions', () => {
		expect(complete('ORDER BY ', 9, cc).map((s) => s.label)).not.toContain('text');
		expect(complete('ORDER BY created ', 17, cc).map((s) => s.label)).toEqual(['ASC', 'DESC', ',']);
	});
	it('replaces the whole word under the cursor', () => {
		const s = complete('status = Do AND type = Bug', 10, cc);
		expect(s[0]).toMatchObject({ label: 'Done', from: 9, to: 11 });
	});
	it('IS then EMPTY', () => {
		expect(complete('assignee IS ', 12, cc).map((s) => s.label)).toEqual(['EMPTY', 'NOT EMPTY']);
		expect(complete('assignee IS NOT ', 16, cc).map((s) => s.label)).toEqual(['EMPTY']);
	});
});

describe('GitHub search split', () => {
	const gh = (q: string, opts = {}) => toGitHubSearch(parse(q), { now: NOW, repos: ['o/web'], ...opts });
	it('maps text, assignee, reporter, labels and repos', () => {
		const r = gh('text ~ "login bug" AND assignee = currentUser() AND reporter = ann AND labels IN (ui, "needs design")');
		expect(r.q).toBe('is:issue "login bug" assignee:@me author:ann label:ui,"needs design" repo:o/web');
		expect(r.postFilter).toBe(false);
	});
	it('maps resolution, type, fixVersion, component, flagged, empties', () => {
		expect(gh(`resolution = "won't do"`).q).toBe('is:issue is:closed reason:"not planned" repo:o/web');
		expect(gh('resolution IS EMPTY AND assignee IS EMPTY').q).toBe('is:issue is:open no:assignee repo:o/web');
		expect(gh('type = Bug AND fixVersion = "v1.0"').q).toBe('is:issue type:Bug milestone:v1.0 repo:o/web');
		expect(gh('type = Bug', { typeMode: 'label' }).q).toBe('is:issue label:type:Bug repo:o/web');
		expect(gh('component = Auth AND flagged = true AND labels != wip').q).toBe(
			'is:issue label:component:Auth label:flagged -label:wip repo:o/web'
		);
	});
	it('maps dates to absolute days', () => {
		expect(gh('created >= 2026-12-01').q).toBe('is:issue created:>=2026-12-01 repo:o/web');
		expect(gh('updated > -7d').q).toBe('is:issue updated:>2026-12-02T12:00:00Z repo:o/web');
	});
	it('leaves Project fields, OR and ORDER BY to the post-filter', () => {
		const r = gh('status = Done AND (type = Bug OR type = Task) AND assignee = ann');
		expect(r.q).toBe('is:issue assignee:ann repo:o/web');
		expect(r.postFilter).toBe(true);
		expect(r.unmapped).toEqual(['status', 'OR']);
		expect(gh('type = Bug ORDER BY priority').postFilter).toBe(true);
	});
});
