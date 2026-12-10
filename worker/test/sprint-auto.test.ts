import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { decodeConfig } from '@boardapp/shared/config';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import { runSprintAutomation } from '../src/sprint-auto';
import { callRoute } from '../src/mcp/server';
import type { Session } from '../src/env';
import { config, issue, itemsPage, project, seedSpace, valuesOf } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

/** Wave 5 batch D: automatic sprint start and complete, sprint commitment, bulk changes without notifications. */

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
	await env.DB.batch([env.DB.prepare('delete from automation_consent'), env.DB.prepare('delete from automation_log')]);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const S1 = { id: 'it_s1', title: 'Sprint 1', startDate: '2026-12-09', duration: 14 };
type Proj = ReturnType<typeof project>;

/** A GitHub mock backed by one Project whose README the routes rewrite. */
function backed(p: Proj, issues: ReturnType<typeof issue>[] = []) {
	return mockGitHub()
		.graphql('Space', () => ({ project: structuredClone(p), issues }))
		.graphql('ProjectRead', () => ({ node: structuredClone(p) }))
		.graphql('Items', itemsPage(issues))
		.graphql('ProjectReadme', () => ({ node: { id: p.id, readme: p.readme } }))
		.graphql('UpdateReadme', (c) => {
			p.readme = (c as GqlCall).variables.readme as string;
			return {};
		})
		.graphql('UpdateIterations', () => ({
			updateProjectV2Field: { projectV2Field: structuredClone(p.fields.nodes.find((f) => f.id === 'F_sprint')) }
		}));
}

/** An issue in the sprint with story points. */
function pointed(n: number, sprintId: string, points: number) {
	const i = issue(n, { statusId: 'st_todo', sprintId });
	const v = valuesOf(`PVTI_${n}`, 'st_todo', sprintId);
	(v.fieldValues.nodes as unknown[]).push({ __typename: 'ProjectV2ItemFieldNumberValue', number: points, field: { id: 'F_points' } });
	i.projectItems.nodes[0] = { project: { id: 'PVT_p1' }, ...v };
	return i;
}

/** Run the cron's sprint step, recording which routes it called as whom. */
async function runCron(keys: string[] = []): Promise<number> {
	const ctx = createExecutionContext();
	const n = await runSprintAutomation(env, Date.now(), ctx, (session: Session, key, params, body) => {
		keys.push(`${session.user.login} ${key}`);
		return callRoute(env, ctx, session, key as never, params, {}, body);
	});
	await waitOnExecutionContext(ctx);
	return n;
}

const withActor = (login: string, patch: Partial<SpaceConfig> = {}): SpaceConfig => {
	const base = config(patch);
	return { ...base, automation: { ...base.automation, actor: { login, consentedAt: '2026-12-01T00:00:00Z' } } };
};

describe('sprint times and automatic start (row 165)', () => {
	it('refuses automatic start without an automation account, stores times and the flag with one', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const p = project({ config: config({ sprints: { [S1.id]: { state: 'future', goal: null, completedAt: null } } }), iterations: [S1] });
		backed(p);
		const body = { auto: true, startAt: '2026-12-09T09:00:00Z', endAt: '2026-12-22T17:00:00Z' };
		const no = await call(`/api/spaces/${sid}/sprints/${S1.id}`, { method: 'PATCH', cookie, body: json(body) });
		expect(no.status).toBe(409);
		expect(await no.text()).toContain('automation account');

		p.readme = project({ config: withActor('alice', { sprints: { [S1.id]: { state: 'future', goal: null, completedAt: null } } }) }).readme;
		const ok = await call(`/api/spaces/${sid}/sprints/${S1.id}`, { method: 'PATCH', cookie, body: json(body) });
		expect(ok.status).toBe(200);
		expect(await ok.json()).toMatchObject({ id: S1.id, auto: true, startAt: body.startAt, endAt: body.endAt });
		expect(decodeConfig(p.readme).sprints[S1.id]).toMatchObject({ state: 'future', auto: true, startAt: body.startAt, endAt: body.endAt });

		// Times alone need no automation account; turning auto off drops the flag.
		const off = await call(`/api/spaces/${sid}/sprints/${S1.id}`, { method: 'PATCH', cookie, body: json({ auto: false }) });
		expect(off.status).toBe(200);
		expect(decodeConfig(p.readme).sprints[S1.id]!.auto).toBeUndefined();
	});

	it('start keeps the times and records the commitment (points and items in the sprint)', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const p = project({ config: withActor('alice', { sprints: { [S1.id]: { state: 'future', goal: null, completedAt: null, endAt: '2026-12-22T17:00:00Z', auto: true } } }), iterations: [S1] });
		backed(p, [pointed(1, S1.id, 5), pointed(2, S1.id, 3), issue(3, { statusId: 'st_todo' })]);
		const res = await call(`/api/spaces/${sid}/sprints/${S1.id}/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 1', start: '2026-12-09', end: '2026-12-22' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ state: 'active', committed: { points: 8, count: 2 }, auto: true, endAt: '2026-12-22T17:00:00Z' });
		expect(decodeConfig(p.readme).sprints[S1.id]).toMatchObject({ state: 'active', committed: { points: 8, count: 2 }, auto: true });
	});
});

describe('hourly cron: automatic sprint start and complete', () => {
	it('does nothing for a space without an automation account', async () => {
		const { userId } = await signIn('alice');
		await seedSpace(userId);
		const gh = mockGitHub();
		expect(await runSprintAutomation(env, Date.now())).toBe(0);
		expect(gh.calls).toEqual([]);
	});

	it('starts a due sprint as the consenting person and logs it', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, 'alice', '2026-12-01T00:00:00Z').run();
		const p = project({ config: withActor('alice', { sprints: { [S1.id]: { state: 'future', goal: 'Ship', completedAt: null, auto: true, startAt: '2026-12-09T09:00:00Z' } } }), iterations: [S1] });
		backed(p, [pointed(1, S1.id, 2)]);
		const calls: string[] = [];
		const n = await runCron(calls);
		expect(n).toBe(1);
		expect(calls).toEqual(['alice GET /spaces/:sid', 'alice POST /spaces/:sid/sprints/:spid/start']);
		expect(decodeConfig(p.readme).sprints[S1.id]).toMatchObject({ state: 'active', goal: 'Ship', committed: { points: 2, count: 1 } });
		const log = await env.DB.prepare('select event, outcome, detail from automation_log where space_id = ?1').bind(sid).all<{ event: string; outcome: string; detail: string }>();
		expect(log.results).toEqual([{ event: 'Sprint "Sprint 1" start time reached', outcome: 'done', detail: 'started Sprint 1' }]);
	});

	it('completes a due sprint and moves its open items to the backlog', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, 'alice', '2026-12-01T00:00:00Z').run();
		const p = project({ config: withActor('alice', { sprints: { [S1.id]: { state: 'active', goal: null, completedAt: null, auto: true, endAt: '2026-12-09T09:30:00Z', committed: { points: 5, count: 2 } } } }), iterations: [S1] });
		const open = issue(1, { statusId: 'st_todo', sprintId: S1.id });
		const done = issue(2, { statusId: 'st_done', sprintId: S1.id });
		const gh = backed(p, [open, done]).graphql('Batch', { o0: {} }).graphql('IssuesByIds', { nodes: [issue(1, { statusId: 'st_todo' })] });
		const n = await runCron();
		expect(n).toBe(1);
		const cfg = decodeConfig(p.readme);
		expect(cfg.sprints[S1.id]).toMatchObject({ state: 'closed', committed: { points: 5, count: 2 } });
		// Only the open item moves (sprint cleared).
		const batch = gh.gqlCalls('Batch');
		expect(batch).toHaveLength(1);
		expect(JSON.stringify(batch[0]!.variables)).toContain('PVTI_1');
		expect(JSON.stringify(batch[0]!.variables)).not.toContain('PVTI_2');
		const log = await env.DB.prepare('select outcome, detail from automation_log where space_id = ?1').bind(sid).all<{ outcome: string; detail: string }>();
		expect(log.results).toEqual([{ outcome: 'done', detail: 'completed Sprint 1, 1 open item moved to the backlog' }]);
	});

	it('skips (and logs) when the config no longer names the consenting person', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, 'alice', '2026-12-01T00:00:00Z').run();
		const p = project({ config: withActor('mallory', { sprints: { [S1.id]: { state: 'future', goal: null, completedAt: null, auto: true, startAt: '2026-12-09T09:00:00Z' } } }), iterations: [S1] });
		backed(p);
		const keys: string[] = [];
		await runCron(keys);
		expect(keys).toEqual(['alice GET /spaces/:sid']);
		expect(decodeConfig(p.readme).sprints[S1.id]!.state).toBe('future');
		const log = await env.DB.prepare('select outcome, detail from automation_log where space_id = ?1').bind(sid).all<{ outcome: string; detail: string }>();
		expect(log.results[0]).toMatchObject({ outcome: 'skipped', detail: expect.stringContaining('no longer name alice') });
	});
});

describe('bulk change without notifications (row 163)', () => {
	async function assignBob(notify?: boolean) {
		const alice = await signIn(`ali${crypto.randomUUID().slice(0, 6)}`);
		const bobLogin = `bob${crypto.randomUUID().slice(0, 6)}`;
		const bob = await signIn(bobLogin);
		const sid = await seedSpace(alice.userId);
		const i1 = issue(1, { statusId: 'st_todo' });
		mockGitHub()
			.graphql('Space', { project: project(), issues: [i1] })
			.on('POST', '/repos/acme/web/issues/1/assignees', {})
			.graphql('IssuesByIds', { nodes: [i1] });
		const res = await call('/api/batch', { method: 'POST', cookie: alice.cookie, body: json({ sid, ops: [{ op: 'assignees', itemId: 'I_1', add: [bobLogin] }], ...(notify === undefined ? {} : { notify }) }) });
		expect(res.status).toBe(200);
		const r = await env.DB.prepare('select kind from notifications where user_id = ?1').bind(bob.userId).all<{ kind: string }>();
		return r.results.map((x) => x.kind);
	}
	it('notifies by default', async () => {
		expect(await assignBob()).toEqual(['assigned']);
	});
	it('notify: false skips our notices for the batch', async () => {
		expect(await assignBob(false)).toEqual([]);
	});
});
