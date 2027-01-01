import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { worklogBody } from '@boardapp/shared/worklog';
import { boardFieldChange, customFieldChange, readFieldChanges } from '../src/field-history';
import { config, issue, itemsPage, project, REPO, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type Call } from './helpers';

// The comment leaves out the year only when it is this year, so the day is fixed (the entries here are of December 2026).
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const TIME = [
	{ __typename: 'ProjectV2Field', id: 'F_est', name: 'Original estimate', dataType: 'NUMBER' },
	{ __typename: 'ProjectV2Field', id: 'F_spent', name: 'Time spent', dataType: 'NUMBER' },
	{ __typename: 'ProjectV2Field', id: 'F_rem', name: 'Remaining', dataType: 'NUMBER' }
];
type Perm = 'admin' | 'write' | 'read';
function proj(o: { time?: boolean; perm?: Perm } = {}) {
	const p = project();
	const perm = o.perm ?? 'admin';
	return {
		...p,
		viewerCanUpdate: perm !== 'read',
		repositories: { nodes: [{ ...REPO, viewerPermission: perm === 'admin' ? 'ADMIN' : perm === 'write' ? 'WRITE' : 'READ' }] },
		fields: { nodes: [...p.fields.nodes, ...(o.time === false ? [] : TIME)] }
	};
}
/** Issue 1 with stored time values (hours). */
function timed(v: { est?: number; spent?: number; rem?: number } = {}) {
	const it = issue(1);
	const nodes = it.projectItems.nodes[0]!.fieldValues.nodes as unknown[];
	if (v.est !== undefined) nodes.push({ __typename: 'ProjectV2ItemFieldNumberValue', number: v.est, field: { id: 'F_est' } });
	if (v.spent !== undefined) nodes.push({ __typename: 'ProjectV2ItemFieldNumberValue', number: v.spent, field: { id: 'F_spent' } });
	if (v.rem !== undefined) nodes.push({ __typename: 'ProjectV2ItemFieldNumberValue', number: v.rem, field: { id: 'F_rem' } });
	return it;
}
let seq = 0;
function comment(login: string, m: number, at: string, o: { r?: number; note?: string; id?: string; canUpdate?: boolean } = {}) {
	return {
		id: o.id ?? `IC_${++seq}`,
		body: worklogBody({ m, d: '2026-12-10', ...(o.r !== undefined ? { r: o.r } : {}), a: login }, o.note ?? '', 2026),
		createdAt: `2026-12-${at}T10:00:00Z`,
		updatedAt: `2026-12-${at}T10:00:00Z`,
		viewerCanUpdate: o.canUpdate ?? true,
		viewerCanDelete: o.canUpdate ?? true,
		author: { login, avatarUrl: null }
	};
}
const plain = { id: 'IC_plain', body: 'An ordinary comment', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', viewerCanUpdate: true, viewerCanDelete: true, author: { login: 'bob', avatarUrl: null } };
const page = (nodes: unknown[]) => ({ node: { id: 'I_1', comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } });
const setVars = (c: Call) => (c.kind === 'graphql' ? c.variables : {});
/** The number values a SetTimeFields mutation writes, by alias, from its variables. */
function written(c: Call): Record<string, number | null> {
	if (c.kind !== 'graphql') return {};
	const out: Record<string, number | null> = {};
	for (const m of c.query.matchAll(/(\w+): (update|clear)ProjectV2ItemFieldValue\(input: \{[^}]*fieldId: \$(\w+)(?:, value: \$(\w+))?/g)) {
		out[m[1]!] = m[2] === 'clear' ? null : (c.variables[m[4]!] as { number: number }).number;
	}
	return out;
}

describe('POST /items/:iid/worklog', () => {
	it('creates the three time fields on first use, posts the entry as a comment and writes the totals', async () => {
		const { cookie, userId } = await signIn('wl-1');
		const sid = await seedSpace(userId);
		let made = 0;
		const gh = mockGitHub()
			.graphql('Space', { project: proj({ time: false }), issues: [issue(1)] })
			.graphql('CreateField', () => ({ createProjectV2Field: { projectV2Field: { ...TIME[made++], __typename: 'ProjectV2Field' } } }))
			.graphql('AddComment', { addComment: { commentEdge: { node: comment('wl-1', 150, '10', { id: 'IC_new', note: 'login fix' }) } } })
			.graphql('WorklogComments', page([plain, comment('wl-1', 150, '10', { id: 'IC_new', note: 'login fix' })]))
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, minutes: 150, started: '2026-12-10', note: 'login fix' }) });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { entry: { id: string; minutes: number; note: string; canEdit: boolean }; totals: unknown; created: string[]; recounted: boolean };
		expect(d.created).toEqual(['Original estimate', 'Time spent', 'Remaining']);
		expect(gh.gqlCalls('CreateField').map((c) => (c.variables.input as { name: string; dataType: string }).dataType)).toEqual(['NUMBER', 'NUMBER', 'NUMBER']);
		expect(d.entry).toMatchObject({ id: 'IC_new', minutes: 150, note: 'login fix', canEdit: true });
		expect(d.totals).toEqual({ estimate: null, spent: 150, remaining: null });
		expect(d.recounted).toBe(false);
		const body = gh.gqlCalls('AddComment')[0]!.variables.body as string;
		expect(body).toMatch(/^<!-- boardapp:worklog \{"m":150,"d":"2026-12-10","a":"wl-1"\} -->\nLogged 2h 30m on 10 Dec: login fix$/);
		expect(written(gh.gqlCalls('SetTimeFields')[0]!)).toEqual({ spent: 2.5 });
	});

	it('reduces the remaining time automatically, or sets it when asked', async () => {
		const { cookie, userId } = await signIn('wl-2');
		const sid = await seedSpace(userId);
		const old = comment('wl-2', 60, '01');
		const gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ est: 8, spent: 1, rem: 7 })] })
			.graphql('AddComment', { addComment: { commentEdge: { node: comment('wl-2', 120, '10', { id: 'IC_a', r: 60 }) } } })
			.graphql('WorklogComments', page([old, comment('wl-2', 120, '10', { id: 'IC_a', r: 60 })]))
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, minutes: 120, started: '2026-12-10', remaining: 60 }) });
		const d = (await res.json()) as { totals: unknown; recounted: boolean };
		expect(d.totals).toEqual({ estimate: 480, spent: 180, remaining: 60 });
		expect(d.recounted).toBe(false);
		expect(written(gh.gqlCalls('SetTimeFields')[0]!)).toEqual({ spent: 3, remaining: 1 });
		expect(gh.gqlCalls('AddComment')[0]!.variables.body).toContain('(remaining set to 1h)');
	});

	it('two people logging at once: the later read sees both entries and the totals are written again', async () => {
		const { cookie, userId } = await signIn('wl-3');
		const sid = await seedSpace(userId);
		const mine = comment('wl-3', 60, '10', { id: 'IC_mine' });
		const theirs = comment('sam', 30, '10', { id: 'IC_theirs' });
		const gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ est: 4, spent: 0 })] })
			.graphql('AddComment', { addComment: { commentEdge: { node: mine } } })
			// First read: only my entry. The check read just after: Sam's entry arrived meanwhile.
			.graphql('WorklogComments', page([mine]), page([mine, theirs]))
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, minutes: 60, started: '2026-12-10' }) });
		const d = (await res.json()) as { totals: unknown };
		expect(d.totals).toEqual({ estimate: 240, spent: 90, remaining: 150 });
		const writes = gh.gqlCalls('SetTimeFields').map(written);
		expect(writes).toEqual([{ spent: 1, remaining: 3 }, { spent: 1.5, remaining: 2.5 }]);
	});

	it('says when the stored totals did not match the entries (and fixes them)', async () => {
		const { cookie, userId } = await signIn('wl-4');
		const sid = await seedSpace(userId);
		const old = comment('wl-4', 60, '01');
		const fresh = comment('wl-4', 30, '10', { id: 'IC_f' });
		mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ spent: 5 })] }) // 5 h stored, but the entries hold 1 h
			.graphql('AddComment', { addComment: { commentEdge: { node: fresh } } })
			.graphql('WorklogComments', page([old, fresh]))
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, minutes: 30, started: '2026-12-10' }) });
		const d = (await res.json()) as { totals: { spent: number }; recounted: boolean };
		expect(d.recounted).toBe(true);
		expect(d.totals.spent).toBe(90);
	});

	it('readers may not log work, and nothing is written', async () => {
		const { cookie, userId } = await signIn('wl-5');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('Space', { project: proj({ perm: 'read' }), issues: [issue(1)] });
		const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, minutes: 30, started: '2026-12-10' }) });
		expect(res.status).toBe(403);
		expect(gh.ops()).toEqual(['Space']);
	});

	it('refuses bad input before any GitHub call', async () => {
		const { cookie, userId } = await signIn('wl-6');
		const sid = await seedSpace(userId);
		const gh = mockGitHub();
		for (const b of [{ minutes: 0, started: '2026-12-10' }, { minutes: 10, started: '10 Dec' }, { minutes: 1.5, started: '2026-12-10' }, { minutes: 10, started: '2026-12-10', note: 'x'.repeat(1001) }]) {
			const res = await call('/api/items/I_1/worklog', { cookie, method: 'POST', body: JSON.stringify({ sid, ...b }) });
			expect(res.status).toBe(400);
		}
		expect(gh.calls).toEqual([]);
	});
});

describe('GET, PATCH and DELETE work log entries', () => {
	it('lists entries (not ordinary comments) with stored and counted totals', async () => {
		const { cookie, userId } = await signIn('wl-7');
		const sid = await seedSpace(userId);
		mockGitHub()
			.graphql('Space', { project: proj({ perm: 'write' }), issues: [timed({ est: 2, spent: 1 })] })
			.graphql('WorklogComments', page([plain, comment('sam', 30, '02'), comment('wl-7', 30, '01', { note: 'a: b' })]));
		const res = await call(`/api/items/I_1/worklog?sid=${sid}`, { cookie });
		const d = (await res.json()) as { entries: { author: { login: string }; note: string; canEdit: boolean }[]; totals: unknown; counted: unknown; fields: unknown; canLog: boolean; canAdmin: boolean };
		expect(d.entries.map((e) => [e.author.login, e.note, e.canEdit])).toEqual([
			['wl-7', 'a: b', true],
			['sam', '', false] // a writer cannot change someone else's entry
		]);
		expect(d.totals).toEqual({ estimate: 120, spent: 60, remaining: null });
		expect(d.counted).toEqual({ spent: 60, remaining: 60 });
		expect(d.fields).toEqual({ estimate: true, spent: true, remaining: true });
		expect([d.canLog, d.canAdmin]).toEqual([true, false]);
	});

	it('a writer cannot edit or delete someone else\'s entry; an admin can, and the author is kept', async () => {
		const { cookie, userId } = await signIn('wl-8');
		const sid = await seedSpace(userId);
		const theirs = comment('sam', 30, '02', { id: 'IC_sam' });
		let gh = mockGitHub()
			.graphql('Space', { project: proj({ perm: 'write' }), issues: [timed()] })
			.graphql('WorklogComments', page([theirs]));
		const patch = () => call('/api/items/I_1/worklog/IC_sam', { cookie, method: 'PATCH', body: JSON.stringify({ sid, minutes: 45, started: '2026-12-09' }) });
		expect((await patch()).status).toBe(403);
		expect((await call(`/api/items/I_1/worklog/IC_sam?sid=${sid}`, { cookie, method: 'DELETE' })).status).toBe(403);
		expect(gh.gqlCalls('EditComment')).toEqual([]);

		const edited = { ...theirs, body: worklogBody({ m: 45, d: '2026-12-09', a: 'sam' }, '', 2026) };
		gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ spent: 0.5 })] })
			.graphql('WorklogComments', page([theirs]), page([edited]))
			.graphql('EditComment', { updateIssueComment: { issueComment: edited } })
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await patch();
		expect(res.status).toBe(200);
		expect((await res.json()) as unknown).toMatchObject({ entry: { minutes: 45, started: '2026-12-09' }, totals: { spent: 45 } });
		expect(gh.gqlCalls('EditComment')[0]!.variables.body).toContain('"a":"sam"');
	});

	it('deleting an entry gives its time back', async () => {
		const { cookie, userId } = await signIn('wl-9');
		const sid = await seedSpace(userId);
		const a = comment('wl-9', 60, '01', { id: 'IC_a' });
		const b = comment('wl-9', 60, '02', { id: 'IC_b' });
		const gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ est: 4, spent: 2, rem: 2 })] })
			.graphql('WorklogComments', page([a, b]), page([a]))
			.graphql('DeleteComment', { deleteIssueComment: { clientMutationId: null } })
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call(`/api/items/I_1/worklog/IC_b?sid=${sid}`, { cookie, method: 'DELETE' });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { totals: unknown }).totals).toEqual({ estimate: 240, spent: 60, remaining: 180 });
		expect(gh.gqlCalls('DeleteComment')[0]!.variables).toEqual({ id: 'IC_b' });
		expect(written(gh.gqlCalls('SetTimeFields')[0]!)).toEqual({ spent: 1, remaining: 3 });
	});

	it('an ordinary comment is not a work log entry', async () => {
		const { cookie, userId } = await signIn('wl-10');
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: proj(), issues: [timed()] }).graphql('WorklogComments', page([plain]));
		expect((await call(`/api/items/I_1/worklog/IC_plain?sid=${sid}`, { cookie, method: 'DELETE' })).status).toBe(404);
	});
});

describe('estimate and recount', () => {
	it('setting the estimate recounts remaining and records the change in History', async () => {
		const { cookie, userId } = await signIn('wl-11');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ spent: 1 })] })
			.graphql('WorklogComments', page([comment('wl-11', 60, '01')]))
			.graphql('SetTimeFields', { estimate: { clientMutationId: null } });
		const res = await call('/api/items/I_1/estimate', { cookie, method: 'PUT', body: JSON.stringify({ sid, minutes: 480 }) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { totals: unknown }).totals).toEqual({ estimate: 480, spent: 60, remaining: 420 });
		expect(written(gh.gqlCalls('SetTimeFields')[0]!)).toEqual({ estimate: 8, remaining: 7 });
		const ev = await readFieldChanges(env, sid, 'I_1');
		expect(ev.map((e) => [e.kind, e.field, e.from, e.to, e.actor?.login])).toEqual([['field', 'Original estimate', null, '1d', 'wl-11']]);
	});

	it('recount is for space admins only', async () => {
		const { cookie, userId } = await signIn('wl-12');
		const sid = await seedSpace(userId);
		let gh = mockGitHub().graphql('Space', { project: proj({ perm: 'write' }), issues: [timed()] });
		expect((await call('/api/items/I_1/worklog/recount', { cookie, method: 'POST', body: JSON.stringify({ sid }) })).status).toBe(403);
		expect(gh.ops()).toEqual(['Space']);
		gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [timed({ spent: 9 })] })
			.graphql('WorklogComments', page([comment('a', 30, '01'), comment('b', 30, '02')]))
			.graphql('SetTimeFields', { spent: { clientMutationId: null } });
		const res = await call('/api/items/I_1/worklog/recount', { cookie, method: 'POST', body: JSON.stringify({ sid }) });
		expect(((await res.json()) as { recounted: boolean; totals: { spent: number } })).toMatchObject({ recounted: true, totals: { spent: 60 } });
		expect(written(gh.gqlCalls('SetTimeFields')[0]!)).toEqual({ spent: 1 });
	});
});

describe('GET /spaces/:sid/worklog (time report)', () => {
	it('reads the entries of the items with time logged only, in one batched call', async () => {
		const { cookie, userId } = await signIn('wl-13');
		const sid = await seedSpace(userId);
		const i1 = timed({ spent: 1.5 });
		const i2 = issue(2, { sprintId: 'it_1' });
		(i2.projectItems.nodes[0]!.fieldValues.nodes as unknown[]).push({ __typename: 'ProjectV2ItemFieldNumberValue', number: 0.5, field: { id: 'F_spent' } });
		const i3 = issue(3); // nothing logged: not read
		const gh = mockGitHub()
			.graphql('Space', { project: proj(), issues: [] })
			.graphql('Items', itemsPage([i1, i2, i3]))
			.graphql('WorklogReport', {
				nodes: [
					{ id: 'I_1', comments: { totalCount: 3, nodes: [{ body: 'hi', createdAt: 't', author: { login: 'x' } }, { body: comment('ana', 90, '01').body, createdAt: 't', author: { login: 'ana' } }, { body: comment('ana', 5, '01').body, createdAt: 't', author: null }] } },
					{ id: 'I_2', comments: { totalCount: 1, nodes: [{ body: comment('bo', 30, '02').body, createdAt: 't', author: { login: 'bo' } }] } }
				]
			});
		const res = await call(`/api/spaces/${sid}/worklog`, { cookie });
		const d = (await res.json()) as { entries: { key: string; login: string; minutes: number; sprintId: string | null }[]; partial: boolean };
		expect(d.entries.map((e) => [e.key, e.login, e.minutes, e.sprintId])).toEqual([
			['APP-1', 'ana', 90, null],
			['APP-2', 'bo', 30, 'it_1']
		]);
		expect(d.partial).toBe(false);
		expect(gh.gqlCalls('WorklogReport')[0]!.variables.ids).toEqual(['I_1', 'I_2']);
	});

	it('a space without the Time spent field has no entries and makes no extra call', async () => {
		const { cookie, userId } = await signIn('wl-14');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('Space', { project: proj({ time: false }), issues: [] });
		expect(await (await call(`/api/spaces/${sid}/worklog`, { cookie })).json()).toEqual({ entries: [], partial: false });
		expect(gh.ops()).toEqual(['Space']);
	});
});

describe('field history (D1, migration 0015)', () => {
	const s = { project: proj() as never, config: config() };
	it('board field changes use names and skip status (GitHub records it)', () => {
		const before = { priorityId: 'pr_low', sprintId: null, points: 3, dueDate: null };
		expect(boardFieldChange(s, before, { field: 'priority', value: 'pr_high' })).toEqual({ field: 'Priority', from: 'Low', to: 'High' });
		expect(boardFieldChange(s, before, { field: 'points', value: 5 })).toEqual({ field: 'Story points', from: '3', to: '5' });
		expect(boardFieldChange(s, before, { field: 'points', value: 3 })).toBeNull();
		expect(boardFieldChange(s, before, { field: 'due', value: '2026-12-31' })).toEqual({ field: 'Due date', from: null, to: '2026-12-31' });
		expect(boardFieldChange(s, before, { field: 'status', value: 'st_done' })).toBeNull();
		expect(customFieldChange({ id: 'F_t', name: 'Team', dataType: 'SINGLE_SELECT', options: [{ id: 'o1', name: 'Web', color: 'BLUE' }] }, null, 'o1')).toEqual({ field: 'Team', from: null, to: 'Web' });
	});

	it('PATCH fields records the change and GET /items/:iid merges it into events in time order', async () => {
		const { cookie, userId } = await signIn('wl-15');
		const sid = await seedSpace(userId);
		mockGitHub()
			.graphql('Space', { project: proj(), issues: [issue(1)] })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1) });
		expect((await call('/api/items/I_1/fields', { cookie, method: 'PATCH', body: JSON.stringify({ sid, field: 'priority', value: 'pr_high' }) })).status).toBe(200);
		mockGitHub()
			.graphql('Space', { project: proj(), issues: [issue(1)] })
			.graphql('ItemDetail', {
				node: {
					body: '',
					bodyHTML: '',
					createdAt: '2026-12-01T00:00:00Z',
					url: 'u',
					viewerCanUpdate: true,
					author: null,
					parent: null,
					subIssues: { nodes: [] },
					blockedBy: { nodes: [] },
					blocking: { nodes: [] },
					timelineItems: { nodes: [] },
					events: { nodes: [{ __typename: 'AssignedEvent', createdAt: '2026-12-02T00:00:00Z', actor: { login: 'bob', avatarUrl: null }, assignee: { login: 'carol' } }] }
				}
			});
		const d = (await (await call(`/api/items/I_1?sid=${sid}`, { cookie })).json()) as { events: { kind: string; field?: string; from: string | null; to: string | null }[] };
		expect(d.events.map((e) => [e.kind, e.field ?? null, e.from, e.to])).toEqual([
			['assigned', null, null, 'carol'],
			['field', 'Priority', null, 'High']
		]);
		// Another space's reader does not see this item's rows (rows are per space and item).
		expect(await readFieldChanges(env, 'another-space', 'I_1')).toEqual([]);
	});

	it('batch field ops record only the ops that went through', async () => {
		const { cookie, userId } = await signIn('wl-16');
		const sid = await seedSpace(userId);
		mockGitHub()
			.graphql('Space', { project: proj(), issues: [issue(1), issue(2)] })
			.graphql('Batch', { o0: { clientMutationId: null }, o1: null, __errors: undefined })
			.graphql('IssuesByIds', { nodes: [issue(1), issue(2)] });
		const res = await call('/api/batch', {
			cookie,
			method: 'POST',
			body: JSON.stringify({ sid, ops: [{ op: 'field', itemId: 'I_1', write: { field: 'points', value: 8 } }, { op: 'field', itemId: 'I_2', write: { field: 'status', value: 'st_prog' } }] })
		});
		expect(res.status).toBe(200);
		expect((await readFieldChanges(env, sid, 'I_1')).map((e) => [e.field, e.to])).toEqual([['Story points', '8']]);
		expect(await readFieldChanges(env, sid, 'I_2')).toEqual([]); // status: GitHub's own timeline has it
	});
});
