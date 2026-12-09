import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closingRefs, parseSmartCommits, statusSlug } from '../src/automation';
import { env } from 'cloudflare:test';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { config, issue, PID, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

async function sign(body: string, secret = 'test'): Promise<string> {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
	return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function deliver(event: string, payload: unknown) {
	const body = json(payload);
	return call('/api/webhooks/github', {
		method: 'POST',
		csrf: false,
		body,
		headers: { 'x-hub-signature-256': await sign(body), 'x-github-delivery': crypto.randomUUID(), 'x-github-event': event }
	});
}

describe('automation parsing', () => {
	it('finds closing references in a PR', () => {
		expect(closingRefs('Fixes #12 and closes acme/api#3. Related to #9. resolved: #4')).toEqual([
			{ repo: null, number: 12 },
			{ repo: 'acme/api', number: 3 },
			{ repo: null, number: 4 }
		]);
	});
	it('parses smart commit commands per key', () => {
		expect(parseSmartCommits('APP-12 #comment Looks good #in-progress\nAPP-3 app-4 #done\nunrelated #done', 'APP')).toEqual([
			{ key: 'APP-12', comment: 'Looks good', statusSlug: 'in-progress' },
			{ key: 'APP-3', statusSlug: 'done' },
			{ key: 'APP-4', statusSlug: 'done' }
		]);
		expect(parseSmartCommits('APP-5 just a mention', 'APP')).toEqual([]);
		expect(statusSlug('In Progress')).toBe('in-progress');
	});
});

/** Record consent the way PUT /automation/actor does (D1 row) and return a config that shows it. */
async function consent(sid: string, userId: string, login: string, patch: Partial<SpaceConfig> = {}): Promise<SpaceConfig> {
	const at = new Date().toISOString();
	await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, login, at).run();
	const base = config(patch);
	return { ...base, automation: { ...base.automation, actor: { login, consentedAt: at } } };
}
async function logOf(sid: string) {
	const r = await env.DB.prepare('select event, outcome, detail from automation_log where space_id = ?1 order by id').bind(sid).all<{ event: string; outcome: string; detail: string }>();
	return r.results;
}
const merged = { action: 'closed', repository: { full_name: 'acme/web' }, pull_request: { number: 5, title: 'Login', body: 'Fixes #1', merged: true }, sender: { login: 'bob' } };

// Every test space links acme/web, so a delivery reaches all of them: start each test with no consent anywhere.
beforeEach(async () => {
	await env.DB.batch([env.DB.prepare('delete from automation_consent'), env.DB.prepare('delete from automation_log')]);
});

describe('automation in poll mode (viewer session)', () => {
	it('the changes poll applies the open-PR rule to a changed to-do item and comments', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = config({ automation: { prOpened: 'st_prog', prMerged: null } });
		const gh = mockGitHub()
			.graphql('Changes', { project: { id: 'P', updatedAt: '2020-01-01T00:00:00Z' }, search: { issueCount: 1, nodes: [{ __typename: 'Issue', id: 'I_1' }] } })
			.graphql('Space', { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('LinkedPrStates', { nodes: [{ id: 'I_1', closedByPullRequestsReferences: { nodes: [{ number: 9, state: 'OPEN', merged: false, isDraft: false }] } }] })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_prog' }) } })
			.on('POST', '/repos/acme/web/issues/1/comments', { id: 1 });
		const res = await call(`/api/spaces/${sid}/changes?since=2026-12-01T00:00:00.000Z`, { cookie });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Changes', 'Space', 'LinkedPrStates', 'SetField', 'Issue', 'POST /repos/acme/web/issues/1/comments']);
		const c = gh.calls.find((x) => x.kind === 'rest') as { body: { body: string } };
		expect(c.body.body).toBe('Moved by automation (PR #9 opened)');
	});

	it('does nothing for a viewer without write access', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = config({ automation: { prOpened: 'st_prog', prMerged: null } });
		const gh = mockGitHub()
			.graphql('Changes', { project: { id: 'P', updatedAt: '2020-01-01T00:00:00Z' }, search: { issueCount: 1, nodes: [{ __typename: 'Issue', id: 'I_1' }] } })
			.graphql('Space', { project: { ...project({ config: cfg }), repositories: { nodes: [{ ...REPO, viewerPermission: 'READ' }] } }, issues: [issue(1, { statusId: 'st_todo' })] });
		const res = await call(`/api/spaces/${sid}/changes?since=2026-12-01T00:00:00.000Z`, { cookie });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Changes', 'Space']);
	});
});

describe('automation from webhooks: consent', () => {
	it('is off by default: nobody consented, so a merged PR makes no GitHub call at all', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId); // alice created the space and has a live session
		const gh = mockGitHub();
		const res = await deliver('pull_request', merged);
		expect(res.status).toBe(202);
		expect(gh.calls).toEqual([]);
		expect(await logOf(sid)).toEqual([]);
	});

	it('a merged PR moves the issue as the consenting person and comments on it', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = await consent(sid, userId, 'alice', { automation: { prOpened: 'st_prog', prMerged: 'st_done' } });
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_1' } } })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } })
			.on('POST', '/repos/acme/web/issues/1/comments', { id: 1 });
		const res = await deliver('pull_request', merged);
		expect(res.status).toBe(202);
		expect(gh.ops()).toContain('CloseAndSet');
		expect(gh.gqlCalls('IssueIdByNumber')[0]!.variables).toEqual({ owner: 'acme', name: 'web', n: 1 });
		const c = gh.calls.find((x) => x.kind === 'rest') as { body: { body: string } };
		expect(c.body.body).toBe('Moved by automation (PR #5 merged)');
		expect(await logOf(sid)).toEqual([{ event: 'PR #5 merged in acme/web', outcome: 'done', detail: 'moved acme/web#1 to Done as alice' }]);
	});

	it('uses only the consenting person, never the space creator', async () => {
		const alice = await signIn('alice', 'gho_alice_creator');
		const bob = await signIn('bob', 'gho_bob_actor');
		const sid = await seedSpace(alice.userId);
		const cfg = await consent(sid, bob.userId, 'bob', { automation: { prOpened: null, prMerged: 'st_done' } });
		const auths: string[] = [];
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_1' } } })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(1, { statusId: 'st_done', state: 'CLOSED' }) } })
			.on('POST', '/repos/acme/web/issues/1/comments', { id: 1 });
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			auths.push(new Request(input as RequestInfo, init).headers.get('authorization') ?? '');
			return inner(input, init);
		});
		await deliver('pull_request', merged);
		expect(auths.length).toBeGreaterThan(0);
		expect(auths.every((a) => a.includes('gho_bob_actor'))).toBe(true);
	});

	it('skips and logs when the consenting person has no live session (revoked or expired)', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await consent(sid, userId, 'alice', { automation: { prOpened: null, prMerged: 'st_done' } });
		await env.DB.prepare('update sessions set revoked_at = ?1 where user_id = ?2').bind(new Date().toISOString(), userId).run();
		const gh = mockGitHub();
		await deliver('pull_request', merged);
		expect(gh.calls).toEqual([]);
		expect(await logOf(sid)).toEqual([{ event: 'PR #5 merged in acme/web', outcome: 'skipped', detail: 'no active session for alice' }]);

		// An expired session (idle limit passed) and one past the 30-day absolute limit are skipped the same way.
		await env.DB.prepare('update sessions set revoked_at = null, expires_at = ?1 where user_id = ?2').bind(new Date(Date.now() - 1000).toISOString(), userId).run();
		await deliver('pull_request', merged);
		await env.DB.prepare('update sessions set expires_at = ?1, created_at = ?2 where user_id = ?3')
			.bind(new Date(Date.now() + 86400_000).toISOString(), new Date(Date.now() - 31 * 86400_000).toISOString(), userId)
			.run();
		await deliver('pull_request', merged);
		expect(gh.calls).toEqual([]);
		expect((await logOf(sid)).map((x) => x.detail)).toEqual(['no active session for alice', 'no active session for alice', 'no active session for alice']);
	});

	it('skips an expired access token that cannot be refreshed', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await consent(sid, userId, 'alice', { automation: { prOpened: null, prMerged: 'st_done' } });
		await env.DB.prepare('update sessions set token_expires_at = ?1 where user_id = ?2').bind(new Date(Date.now() - 1000).toISOString(), userId).run();
		const gh = mockGitHub();
		await deliver('pull_request', merged);
		expect(gh.calls).toEqual([]);
		expect((await logOf(sid))[0]!.outcome).toBe('skipped');
	});

	it('skips and logs when the consenting person lost write access to the repo', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = await consent(sid, userId, 'alice', { automation: { prOpened: null, prMerged: 'st_done' } });
		const readOnly = { ...project({ config: cfg }), repositories: { nodes: [{ ...REPO, viewerPermission: 'READ' }] } };
		const gh = mockGitHub()
			.graphql('Space', { project: readOnly, issues: [] }, { project: readOnly, issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_1' } } });
		await deliver('pull_request', merged);
		expect(gh.ops()).toEqual(['Space', 'IssueIdByNumber', 'Space']);
		expect(await logOf(sid)).toEqual([{ event: 'PR #5 merged in acme/web', outcome: 'skipped', detail: 'alice has no write access to acme/web' }]);
	});

	it('skips when the config no longer names the consenting person (edited on github.com)', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		await consent(sid, userId, 'alice');
		const cfg = config({ automation: { prOpened: null, prMerged: 'st_done', actor: { login: 'mallory', consentedAt: '2026-12-09T00:00:00Z' } } });
		const gh = mockGitHub().graphql('Space', { project: project({ config: cfg }), issues: [] });
		await deliver('pull_request', merged);
		expect(gh.ops()).toEqual(['Space']);
		expect((await logOf(sid))[0]!.detail).toContain('no longer name alice');
	});

	it('does nothing for a PR closed without merging, or with no rule', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = await consent(sid, userId, 'alice');
		const gh = mockGitHub().graphql('Space', { project: project({ config: cfg }), issues: [] });
		await deliver('pull_request', { ...merged, pull_request: { number: 5, body: 'Fixes #1', merged: false } });
		await deliver('pull_request', { action: 'opened', repository: { full_name: 'acme/web' }, pull_request: { number: 6, body: 'Fixes #1' } });
		expect(gh.ops().filter((o) => o !== 'Space')).toEqual([]);
	});

	it('smart commits comment and move (with a comment) when the space turns them on and someone consented', async () => {
		const { userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const cfg = await consent(sid, userId, 'alice', { smartCommits: true });
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(2, { statusId: 'st_todo' })] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_2' } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: { ...issue(2, { statusId: 'st_prog' }) } })
			.on('POST', '/repos/acme/web/issues/2/comments', { id: 1 });
		await deliver('push', { repository: { full_name: 'acme/web' }, commits: [{ id: 'abcdef1234', message: 'APP-2 #comment Started #in-progress', author: { username: 'bob' } }] });
		const comments = gh.calls.filter((x) => x.kind === 'rest' && x.path.endsWith('/comments')) as unknown as { body: { body: string } }[];
		expect(comments[0]?.body.body).toContain('Started');
		expect(comments[0]?.body.body).toContain('abcdef1');
		expect(comments[1]?.body.body).toBe('Moved by automation (commit abcdef1 by bob)');
		expect(gh.ops()).toContain('SetField');
	});

	it('smart commits do nothing without consent', async () => {
		const { userId } = await signIn('alice');
		await seedSpace(userId);
		const gh = mockGitHub();
		await deliver('push', { repository: { full_name: 'acme/web' }, commits: [{ id: 'abcdef1234', message: 'APP-2 #done', author: { username: 'bob' } }] });
		expect(gh.calls).toEqual([]);
	});
});

describe('automation consent routes', () => {
	function readmeMock(cfg: SpaceConfig, perm = 'ADMIN') {
		const p = { ...project({ config: cfg }), repositories: { nodes: [{ ...REPO, viewerPermission: perm }] } };
		return mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('ProjectReadme', () => ({ node: { id: PID, readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return { updateProjectV2: { projectV2: { id: PID } } };
			});
	}

	it('PUT records the signed-in admin; GET shows it; DELETE turns it off', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		readmeMock(config());
		const off = await call(`/api/spaces/${sid}/automation`, { cookie });
		expect(((await off.json()) as { actor: unknown }).actor).toBeNull();
		const on = await call(`/api/spaces/${sid}/automation/actor`, { method: 'PUT', cookie });
		expect(on.status).toBe(200);
		expect(((await on.json()) as { actor: { login: string } }).actor.login).toBe('alice');
		const row = await env.DB.prepare('select user_id from automation_consent where space_id = ?1').bind(sid).first<{ user_id: string }>();
		expect(row?.user_id).toBe(userId);
		const del = await call(`/api/spaces/${sid}/automation/actor`, { method: 'DELETE', cookie });
		expect(((await del.json()) as { actor: unknown }).actor).toBeNull();
		expect(await env.DB.prepare('select 1 from automation_consent where space_id = ?1').bind(sid).first()).toBeNull();
	});

	it('only admins can consent', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		readmeMock(config(), 'WRITE');
		const res = await call(`/api/spaces/${sid}/automation/actor`, { method: 'PUT', cookie });
		expect(res.status).toBe(403);
		expect(await env.DB.prepare('select 1 from automation_consent where space_id = ?1').bind(sid).first()).toBeNull();
	});

	it('a config PATCH cannot name an automation account', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const gh = readmeMock(config());
		const res = await call(`/api/spaces/${sid}/config`, {
			method: 'PATCH',
			cookie,
			body: json({ rev: config().rev, patch: { automation: { prOpened: null, prMerged: 'st_done', actor: { login: 'bob', consentedAt: '2026-12-09T00:00:00Z' } } } })
		});
		expect(res.status).toBe(200);
		const out = (await res.json()) as { config: SpaceConfig };
		expect(out.config.automation.actor ?? null).toBeNull();
		expect(out.config.automation.prMerged).toBe('st_done');
		expect(gh.ops()).toContain('UpdateReadme');
	});
});
