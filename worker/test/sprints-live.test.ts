import { env } from 'cloudflare:test';
import { decodeConfig, encodeConfig } from '@boardapp/shared/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, itemsPage, pagedItems, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Fresh field read and iteration writes (echoing what was sent) for handlers that write the Sprint field. */
function withIterations(gh: ReturnType<typeof mockGitHub>, p: ReturnType<typeof project>) {
	return gh.graphql('ProjectRead', () => ({ node: structuredClone(p) })).graphql('UpdateIterations', (c) => {
		const its = ((c as GqlCall).variables.input as { iterationConfiguration: { iterations: { id?: string }[] } }).iterationConfiguration.iterations;
		const f = p.fields.nodes.find((n) => n.id === 'F_sprint')!;
		f.configuration = { duration: 14, startDay: 1, iterations: its.map((i) => ({ ...i, id: i.id ?? 'it3' })) as never, completedIterations: [] };
		return { updateProjectV2Field: { projectV2Field: structuredClone(f) } };
	});
}

const IT1 = { id: 'it1', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 };
const IT2 = { id: 'it2', title: 'Sprint 2', startDate: '2026-12-15', duration: 14 };

function activeConfig() {
	return config({
		sprints: { it1: { state: 'active', goal: 'Ship', completedAt: null }, it2: { state: 'future', goal: null, completedAt: null } }
	});
}

describe('sprints', () => {
	it('complete returns the open items of the sprint and the target, and marks it closed', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-09T08:00:00Z'));
		const p = project({ config: activeConfig(), iterations: [IT1, IT2] });
		const gh = withIterations(mockGitHub(), p)
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql(
				'Items',
				itemsPage([
					issue(1, { sprintId: 'it1', statusId: 'st_prog' }),
					issue(2, { sprintId: 'it1', statusId: 'st_done', state: 'CLOSED' }),
					issue(3, { sprintId: 'it1', statusId: 'st_done' }), // open but done category
					issue(4, { sprintId: 'it2', statusId: 'st_todo' }),
					issue(5, { sprintId: 'it1', statusId: null })
				])
			)
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const res = await call(`/api/spaces/${sid}/sprints/it1/complete`, { method: 'POST', cookie, body: json({ destination: 'it2' }) });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { openItemIds: string[]; target: string | null; sprint: { state: string } };
		expect(d.openItemIds).toEqual(['I_1', 'I_5']);
		expect(d.target).toBe('it2');
		expect(d.sprint.state).toBe('closed');
		expect(decodeConfig(p.readme).sprints['it1']).toMatchObject({ state: 'closed', goal: 'Ship' });
		// Completed early: the iteration is cut to end today (9 Dec), keeping its id.
		const cut = (gh.gqlCalls('UpdateIterations')[0]!.variables.input as { iterationConfiguration: { iterations: { id?: string; duration: number }[] } }).iterationConfiguration.iterations;
		expect(cut.map((i) => [i.id, i.duration])).toEqual([['it1', 9], ['it2', 14]]);

		const back = await call(`/api/spaces/${sid}/sprints/it1/complete`, { method: 'POST', cookie, body: json({ destination: 'backlog' }) });
		expect(back.status).toBe(409); // already closed
	});

	it('REV-02: completion pages through every item; the sprint closes only when the scan is done', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: activeConfig(), iterations: [IT1, IT2] });
		withIterations(mockGitHub(), p)
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('Items', pagedItems(45, (k) => (k === 40 ? [issue(4001, { sprintId: 'it1', statusId: 'st_prog' })] : [issue(k + 1, { sprintId: 'it2', statusId: 'st_todo' })])))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const r1 = await call(`/api/spaces/${sid}/sprints/it1/complete`, { method: 'POST', cookie, body: json({ destination: 'it2' }) });
		const a = (await r1.json()) as { openItemIds: string[]; cursor: string | null; sprint: { state: string } };
		expect(a.cursor).toBeTruthy();
		expect(a.sprint.state).toBe('active');
		expect(decodeConfig(p.readme).sprints['it1']!.state).toBe('active');
		const r2 = await call(`/api/spaces/${sid}/sprints/it1/complete`, { method: 'POST', cookie, body: json({ destination: 'it2', cursor: a.cursor }) });
		const b = (await r2.json()) as { openItemIds: string[]; cursor: string | null; sprint: { state: string } };
		expect(b.openItemIds).toEqual(['I_4001']);
		expect(b.cursor).toBeNull();
		expect(b.sprint.state).toBe('closed');
	});

	it('REV-07: a config write applies to the README as it is now, keeping a change made since the request loaded it', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: config({ sprints: { it2: { state: 'future', goal: null, completedAt: null } } }), iterations: [IT1, IT2] });
		const loaded = structuredClone(p);
		// Admin B renamed the space after our request loaded the config.
		p.readme = encodeConfig('', { ...config({ sprints: { it2: { state: 'future', goal: null, completedAt: null } } }), rev: 4, name: 'Renamed by B' });
		const gh = withIterations(mockGitHub(), p)
			.graphql('Space', () => ({ project: structuredClone(loaded), issues: [] }))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			})
			.graphql('Items', itemsPage([]));
		const res = await call(`/api/spaces/${sid}/sprints/it2/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: IT2.startDate, end: '2026-12-28' }) });
		expect(res.status).toBe(200);
		const cfg = decodeConfig(p.readme);
		expect(cfg.name).toBe('Renamed by B');
		expect(cfg.sprints['it2']!.state).toBe('active');
		expect(cfg.rev).toBe(5);
		const ops = gh.ops();
		expect(ops.slice(ops.indexOf('UpdateReadme') - 1, ops.indexOf('UpdateReadme') + 2)).toEqual(['ProjectReadme', 'UpdateReadme', 'ProjectReadme']);
	});

	it('start refuses while another sprint is active', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project({ config: activeConfig(), iterations: [IT1, IT2] }), issues: [] });
		const res = await call(`/api/spaces/${sid}/sprints/it2/start`, { method: 'POST', cookie, body: json({ name: 'Sprint 2', start: '2026-12-15', end: '2026-12-28' }) });
		expect(res.status).toBe(409);
	});

	it('creating a sprint resends existing iteration ids', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project({ config: activeConfig(), iterations: [IT1, IT2] });
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('ProjectRead', () => ({ node: structuredClone(p) }))
			.graphql('UpdateIterations', (c) => {
				const its = ((c as GqlCall).variables.input as { iterationConfiguration: { iterations: { id?: string }[] } }).iterationConfiguration.iterations;
				return {
					updateProjectV2Field: {
						projectV2Field: {
							id: 'F_sprint',
							name: 'Sprint',
							dataType: 'ITERATION',
							configuration: { duration: 14, startDay: 1, iterations: its.map((i) => ({ ...i, id: i.id ?? 'it3' })), completedIterations: [] }
						}
					}
				};
			})
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const res = await call(`/api/spaces/${sid}/sprints`, { method: 'POST', cookie, body: json({ name: 'Sprint 3', start: '2026-12-29', duration: 14 }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ id: 'it3', state: 'future', title: 'Sprint 3' });
		const sent = (gh.gqlCalls('UpdateIterations')[0]!.variables.input as { iterationConfiguration: { iterations: { id?: string }[] } }).iterationConfiguration.iterations;
		expect(sent.map((i) => i.id)).toEqual(['it1', 'it2', undefined]);
		expect(decodeConfig(p.readme).sprints['it3']).toMatchObject({ state: 'future' });
	});
});

async function sign(body: string, secret = 'test'): Promise<string> {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
	return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('webhooks', () => {
	const payload = json({ action: 'edited', issue: { node_id: 'I_1' }, repository: { full_name: 'acme/web' }, sender: { login: 'bob' } });

	it('rejects a bad signature', async () => {
		const res = await call('/api/webhooks/github', {
			method: 'POST',
			csrf: false,
			body: payload,
			headers: { 'x-hub-signature-256': await sign(payload, 'wrong'), 'x-github-delivery': 'd-bad', 'x-github-event': 'issues' }
		});
		expect(res.status).toBe(401);
		const row = await env.DB.prepare("select count(*) as n from webhook_deliveries where delivery_id = 'd-bad'").first<{ n: number }>();
		expect(row!.n).toBe(0);
	});

	it('REV-29: a delivery that fails half way is not recorded, so its redelivery is processed', async () => {
		const bad = '{not json';
		const headers = { 'x-hub-signature-256': await sign(bad), 'x-github-delivery': 'd-half', 'x-github-event': 'issues' };
		expect((await call('/api/webhooks/github', { method: 'POST', csrf: false, body: bad, headers })).status).toBe(400);
		const row = await env.DB.prepare("select count(*) as n from webhook_deliveries where delivery_id = 'd-half'").first<{ n: number }>();
		expect(row!.n).toBe(0);
	});

	it('accepts a signed delivery once and dedupes repeats', async () => {
		const { userId } = await signIn();
		await seedSpace(userId);
		const headers = { 'x-hub-signature-256': await sign(payload), 'x-github-delivery': 'd-1', 'x-github-event': 'issues' };
		const first = await call('/api/webhooks/github', { method: 'POST', csrf: false, body: payload, headers });
		expect(first.status).toBe(202);
		expect(await first.json()).toEqual({ accepted: true });
		const again = await call('/api/webhooks/github', { method: 'POST', csrf: false, body: payload, headers });
		expect(again.status).toBe(200);
		expect(await again.json()).toEqual({ accepted: false });
	});
});

describe('live', () => {
	it('upgrades into the space room after checking access', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().graphql('CanRead', { node: { id: 'PVT_p1' } });
		const res = await call(`/api/spaces/${sid}/live`, { cookie, headers: { upgrade: 'websocket', origin: 'http://localhost' } });
		expect(res.status).toBe(101);
		const ws = res.webSocket!;
		ws.accept();
		const got = new Promise<string>((resolve) => ws.addEventListener('message', (e) => resolve(String(e.data))));
		const { sendHint } = await import('../src/space-room');
		await sendHint(env, sid, { t: 'items', ids: ['I_1'], by: 'alice', at: 'now' });
		expect(JSON.parse(await got)).toMatchObject({ t: 'items', ids: ['I_1'] });
		ws.close();
	});

	it('REV-20: refuses a handshake from another origin (or none)', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('CanRead', { node: { id: 'PVT_p1' } });
		for (const origin of ['https://evil.example', undefined]) {
			const headers: Record<string, string> = { upgrade: 'websocket' };
			if (origin) headers.origin = origin;
			const res = await call(`/api/spaces/${sid}/live`, { cookie, headers });
			expect(res.status).toBe(403);
		}
		expect(gh.gqlCalls('CanRead')).toHaveLength(0);
	});

	it('refuses users who cannot read the Project', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		mockGitHub().graphql('CanRead', { node: null });
		const res = await call(`/api/spaces/${sid}/live`, { cookie, headers: { upgrade: 'websocket', origin: 'http://localhost' } });
		expect(res.status).toBe(404);
	});
});
