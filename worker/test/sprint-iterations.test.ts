import { decodeConfig } from '@boardapp/shared/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, itemsPage, project } from './fixtures';
import { call, json, mockGitHub, signIn, type Call, type GitHubMock, type GqlCall } from './helpers';
import { seedSpace } from './fixtures';

/**
 * Sprint iteration writes against a simulated GitHub that, like the real one, keys iterations by
 * date: when two iterations share a start date only the first survives and the other id is gone
 * (that is how Sprint 2 vanished on 2026-12-09). Today is pinned to 2026-12-09.
 */

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-09T08:07:00Z'));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

type It = { id: string; title: string; startDate: string; duration: number };
type Proj = ReturnType<typeof project>;
type SentIt = { id?: string; title: string; startDate: string; duration: number };

const end = (i: It) => {
	const d = new Date(i.startDate + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + i.duration - 1);
	return d.toISOString().slice(0, 10);
};
const sprintCfg = (p: Proj) => p.fields.nodes.find((f) => f.id === 'F_sprint')!.configuration as { iterations: It[]; completedIterations: It[] };
const allIts = (p: Proj) => [...sprintCfg(p).completedIterations, ...sprintCfg(p).iterations];
const sentIts = (c: GqlCall) => (c.variables.input as { iterationConfiguration: { iterations: SentIt[] } }).iterationConfiguration.iterations;

/** Apply an iteration write the way GitHub does: new ids for new rows, same-start rows collapse, split by today. */
function applyWrite(p: Proj, sent: SentIt[], opts: { drop?: string } = {}): void {
	let n = allIts(p).length;
	const out: It[] = [];
	for (const s of sent) {
		if (out.some((o) => o.startDate === s.startDate)) continue; // GitHub keeps one per start date
		if (s.id && s.id === opts.drop) continue;
		out.push({ id: s.id ?? `new${++n}`, title: s.title, startDate: s.startDate, duration: s.duration });
	}
	const today = new Date().toISOString().slice(0, 10);
	const cfg = sprintCfg(p);
	cfg.completedIterations = out.filter((i) => end(i) < today);
	cfg.iterations = out.filter((i) => end(i) >= today);
}

function fieldReply(p: Proj) {
	const cfg = sprintCfg(p);
	return { updateProjectV2Field: { projectV2Field: { __typename: 'ProjectV2IterationField', id: 'F_sprint', name: 'Sprint', dataType: 'ITERATION', configuration: { duration: 14, startDay: 1, ...structuredClone(cfg) } } } };
}

/** A GitHub mock backed by one mutable Project. `stale` makes the Space load return an older snapshot. */
function simulate(p: Proj, o: { stale?: Proj; updateIterations?: (c: Call) => unknown } = {}): GitHubMock {
	return mockGitHub()
		.graphql('Space', () => ({ project: structuredClone(o.stale ?? p), issues: [] }))
		.graphql('ProjectRead', () => ({ node: structuredClone(p) }))
		.graphql(
			'UpdateIterations',
			o.updateIterations ??
				((c) => {
					applyWrite(p, sentIts(c as GqlCall));
					return fieldReply(p);
				})
		)
		.graphql('Items', itemsPage([]))
		.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
		.graphql('UpdateReadme', (c) => {
			p.readme = (c as GqlCall).variables.readme as string;
			return {};
		});
}

const S1 = { id: '6b08903f', title: 'Sprint 1', startDate: '2026-12-09', duration: 14 };

describe('sprint iterations on GitHub', () => {
	it('complete Sprint 1 today, create Sprint 2, start it today: both ids stay, Sprint 1 is cut, Sprint 2 is active', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: config({ sprints: { [S1.id]: { state: 'active', goal: null, completedAt: null } } }), iterations: [S1] });
		const gh = simulate(p);

		const done = await call(`/api/spaces/${sid}/sprints/${S1.id}/complete`, { method: 'POST', cookie, body: json({ destination: 'backlog' }) });
		expect(done.status).toBe(200);
		expect(allIts(p).find((i) => i.id === S1.id)).toMatchObject({ startDate: '2026-12-09', duration: 1 });

		const created = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-23', duration: 14 }) });
		expect(created.status).toBe(200);
		const s2 = (await created.json()) as { id: string };

		const started = await call(`/api/spaces/${sid}/sprints/${s2.id}/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-09', end: '2026-12-23' }) });
		expect(started.status).toBe(200);
		const sp = (await started.json()) as { id: string; state: string; startDate: string; duration: number };
		// Sprint 1 already holds 9 December, so Sprint 2 starts the next day and keeps its end date.
		expect(sp).toMatchObject({ id: s2.id, state: 'active', startDate: '2026-12-10', duration: 14 });

		const ids = allIts(p).map((i) => i.id);
		expect(ids).toContain(S1.id);
		expect(ids).toContain(s2.id);
		expect(allIts(p).find((i) => i.id === S1.id)!.duration).toBe(1);
		const cfg = decodeConfig(p.readme);
		expect(cfg.sprints[S1.id]!.state).toBe('closed');
		expect(cfg.sprints[s2.id]!.state).toBe('active');
		for (const c of gh.gqlCalls('UpdateIterations')) {
			const starts = sentIts(c).map((i) => i.startDate);
			expect(new Set(starts).size).toBe(starts.length);
			expect([...starts].sort()).toEqual(starts);
		}
	});

	it('real data: Sprint 1 completed today but never cut, starting Sprint 2 today to 22 Dec works', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const S2 = { id: '3ba2c59b', title: 'Sprint 2', startDate: '2026-12-23', duration: 14 };
		const p = project({
			config: config({
				sprints: {
					[S1.id]: { state: 'closed', goal: null, completedAt: '2026-12-09T08:07:52Z' },
					[S2.id]: { state: 'future', goal: null, completedAt: null }
				}
			}),
			iterations: [S1, S2]
		});
		const gh = simulate(p);
		const res = await call(`/api/spaces/${sid}/sprints/${S2.id}/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-09', end: '2026-12-22' }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: S2.id, state: 'active', startDate: '2026-12-10', duration: 13 });
		expect(allIts(p).map((i) => [i.id, i.startDate, i.duration])).toEqual([
			[S1.id, '2026-12-09', 1],
			[S2.id, '2026-12-10', 13]
		]);
		// Both ids sent back with their ids (items keep their Sprint value), one write, no duplicate start.
		const writes = gh.gqlCalls('UpdateIterations');
		expect(writes).toHaveLength(1);
		expect(sentIts(writes[0]!).map((i) => i.id)).toEqual([S1.id, S2.id]);
		const cfg = decodeConfig(p.readme);
		expect(cfg.sprints[S1.id]!.state).toBe('closed');
		expect(cfg.sprints[S2.id]!.state).toBe('active');
	});

	it('starting a sprint cuts an earlier closed sprint instead of overlapping it', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const old = { id: 'old', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 };
		const next = { id: 'nxt', title: 'Sprint 2', startDate: '2026-12-15', duration: 14 };
		const p = project({
			config: config({ sprints: { old: { state: 'closed', goal: null, completedAt: '2026-12-08T10:00:00Z' }, nxt: { state: 'future', goal: null, completedAt: null } } }),
			iterations: [old, next]
		});
		simulate(p);
		const res = await call(`/api/spaces/${sid}/sprints/nxt/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-09', end: '2026-12-22' }) });
		expect(res.status).toBe(200);
		expect(allIts(p).find((i) => i.id === 'old')).toMatchObject({ startDate: '2026-12-01', duration: 8 });
		expect(allIts(p).find((i) => i.id === 'nxt')).toMatchObject({ startDate: '2026-12-09', duration: 14 });
	});

	it('two quick creates get distinct start dates even from a stale load', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: config({ sprints: { [S1.id]: { state: 'active', goal: null, completedAt: null } } }), iterations: [S1] });
		const stale = structuredClone(p);
		simulate(p, { stale });
		const a = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-23', duration: 14 }) });
		const b = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 3', start: '2026-12-23', duration: 14 }) });
		expect(a.status).toBe(200);
		expect(b.status).toBe(200);
		const sa = (await a.json()) as { id: string; startDate: string };
		const sb = (await b.json()) as { id: string; startDate: string };
		expect(sa.id).not.toBe(sb.id);
		expect(sa.startDate).toBe('2026-12-23');
		expect(sb.startDate).toBe('2027-01-06');
		expect(allIts(p).map((i) => i.id)).toEqual([S1.id, sa.id, sb.id]);
	});

	it('a create refused by GitHub is retried once on a fresh read, then reported as 409 with the GitHub message', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ iterations: [S1] });
		let calls = 0;
		simulate(p, {
			updateIterations: (c) => {
				calls++;
				if (calls === 1) return Response.json({ errors: [{ message: 'Iterations cannot overlap' }] });
				applyWrite(p, sentIts(c as GqlCall));
				return fieldReply(p);
			}
		});
		const ok = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-23', duration: 14 }) });
		expect(ok.status).toBe(200);
		expect(calls).toBe(2);

		const p2 = project({ iterations: [S1] });
		simulate(p2, { updateIterations: () => Response.json({ errors: [{ message: 'Iterations cannot overlap' }] }) });
		const bad = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-23', duration: 14 }) });
		expect(bad.status).toBe(409);
		const e = (await bad.json()) as { error: { code: string; message: string } };
		expect(e.error.code).toBe('sprint_conflict');
		expect(e.error.message).toContain('Iterations cannot overlap');
	});

	it('starting before the end of a sprint that is still active is refused with 409', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const next = { id: 'nxt', title: 'Sprint 2', startDate: '2026-12-23', duration: 14 };
		const p = project({ config: config({ sprints: { [S1.id]: { state: 'active', goal: null, completedAt: null } } }), iterations: [S1, next] });
		const gh = simulate(p);
		const res = await call(`/api/spaces/${sid}/sprints/nxt/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-09', end: '2026-12-22' }) });
		expect(res.status).toBe(409);
		expect(((await res.json()) as { error: { message: string } }).error.message).toContain('still active');
		expect(gh.ops()).not.toContain('UpdateIterations');
	});

	it('when GitHub drops a known id, the previous list is written back and the request fails', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const old = { id: 'old', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 };
		const next = { id: 'nxt', title: 'Sprint 2', startDate: '2026-12-15', duration: 14 };
		const p = project({
			config: config({ sprints: { old: { state: 'closed', goal: null, completedAt: '2026-12-08T10:00:00Z' }, nxt: { state: 'future', goal: null, completedAt: null } } }),
			iterations: [old, next]
		});
		let calls = 0;
		const gh = simulate(p, {
			updateIterations: (c) => {
				calls++;
				applyWrite(p, sentIts(c as GqlCall), calls === 1 ? { drop: 'nxt' } : {});
				return fieldReply(p);
			}
		});
		const res = await call(`/api/spaces/${sid}/sprints/nxt/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-09', end: '2026-12-22' }) });
		expect(res.status).toBe(409);
		const e = (await res.json()) as { error: { code: string; details: { lost: string[]; restored: boolean } } };
		expect(e.error.code).toBe('sprint_ids_dropped');
		expect(e.error.details).toEqual({ lost: ['nxt'], restored: true });
		const writes = gh.gqlCalls('UpdateIterations');
		expect(writes).toHaveLength(2);
		expect(sentIts(writes[1]!)).toEqual([
			{ id: 'old', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 },
			{ id: 'nxt', title: 'Sprint 2', startDate: '2026-12-15', duration: 14 }
		]);
		expect(allIts(p).map((i) => i.id)).toEqual(['old', 'nxt']);
		expect(decodeConfig(p.readme).sprints['nxt']!.state).toBe('future'); // never marked active
	});

	it('config meta for a vanished iteration is ignored as the active sprint and dropped on the next write', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const s2 = { id: 'it2', title: 'Sprint 2', startDate: '2026-12-23', duration: 14 };
		const p = project({
			config: config({
				sprints: {
					[S1.id]: { state: 'closed', goal: null, completedAt: '2026-12-09T08:07:00Z' },
					'4f344ee1': { state: 'active', goal: null, completedAt: null },
					it2: { state: 'future', goal: null, completedAt: null }
				}
			}),
			iterations: [{ ...S1, duration: 1 }, s2]
		});
		simulate(p);
		const res = await call(`/api/spaces/${sid}/sprints/it2/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-10', end: '2026-12-23' }) });
		expect(res.status).toBe(200);
		const cfg = decodeConfig(p.readme);
		expect(cfg.sprints['4f344ee1']).toBeUndefined();
		expect(cfg.sprints['it2']!.state).toBe('active');
	});
});
