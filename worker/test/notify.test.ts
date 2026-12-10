import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import {
	assigneeEvents,
	commentEvents,
	DEFAULT_PREFS,
	extractMentions,
	fieldEvent,
	newMentions,
	notify,
	selectRecipients,
	sprintEvent,
	wants,
	type ItemFacts,
	type NotifyEvent
} from '../src/notify';
import { issue, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const uniq = (p: string) => `${p}${Math.floor(Math.random() * 1e8)}`;

describe('mentions', () => {
	it('finds @logins, skips code, e-mail and team mentions', () => {
		expect(extractMentions('hey @Bob and @carol-x, cc @bob. mail a@b.com `@code` @org/team')).toEqual(['bob', 'carol-x']);
		expect(extractMentions('```\n@inblock\n```\n(@paren)')).toEqual(['paren']);
		expect(newMentions('hi @a', 'hi @a and @b')).toEqual(['b']);
	});
});

describe('recipient selection', () => {
	it('assignees, author and watchers, minus the actor, deduped case-insensitively', () => {
		expect(selectRecipients({ actor: 'Alice', assignees: ['alice', 'Bob'], author: 'carol' }, ['bob', 'dave']).sort()).toEqual(['bob', 'carol', 'dave']);
	});
	it('targets replace the usual audience', () => {
		expect(selectRecipients({ actor: 'alice', assignees: ['bob'], author: 'carol', targets: ['dave', 'alice'] }, ['erin'])).toEqual(['dave']);
	});
	it('exclude drops people who get a different event', () => {
		expect(selectRecipients({ actor: 'alice', assignees: ['bob', 'carol'], exclude: ['Carol'] })).toEqual(['bob']);
	});
	it('a comment gives mentioned people "mentioned", not also "commented"', () => {
		const f: ItemFacts = { spaceId: 's', spaceKey: 'APP', issueId: 'I', key: 'APP-1', number: 1, assignees: ['bob', 'carol'], author: 'dave' };
		const [m, c] = commentEvents(f, 'alice', 'ping @carol');
		expect(m!.kind).toBe('mentioned');
		expect(selectRecipients(m!)).toEqual(['carol']);
		expect(c!.kind).toBe('commented');
		expect(selectRecipients(c!).sort()).toEqual(['bob', 'dave']);
	});
	it('assignment changes target only the people added or removed', () => {
		const f: ItemFacts = { spaceId: 's', spaceKey: 'APP', issueId: 'I', key: 'APP-1', number: 1, assignees: ['bob'] };
		const evs = assigneeEvents(f, 'alice', ['bob', 'carol'], ['bob', 'dave'], 'Fix login');
		expect(evs.map((e) => [e.kind, e.targets])).toEqual([
			['assigned', ['dave']],
			['unassigned', ['carol']]
		]);
	});
	it('field events name the new value', () => {
		const f: ItemFacts = { spaceId: 's', spaceKey: 'APP', issueId: 'I', key: 'APP-1', number: 1, assignees: [] };
		expect(fieldEvent(f, 'a', 'status', 'In Review')!.summary).toBe('moved APP-1 to In Review');
		expect(fieldEvent(f, 'a', 'sprint', null)!.summary).toBe('moved APP-1 to the backlog');
		expect(fieldEvent(f, 'a', 'points', null)).toBeNull();
	});
});

describe('REV-17: links keep the repo segment', () => {
	it('push URLs and stored keys map to item/<repo>-<n> in multi-repo spaces', async () => {
		const { itemUrl } = await import('../src/notify');
		const { routeFromKey } = await import('@boardapp/shared/keys');
		expect(itemUrl({ spaceKey: 'APP', number: 7, issueKey: 'APP-api-7' })).toBe('/s/APP/item/api-7');
		expect(itemUrl({ spaceKey: 'APP', number: 7, issueKey: 'APP-7' })).toBe('/s/APP/item/7');
		expect(routeFromKey('APP-my-repo-12')).toBe('my-repo-12');
	});
});

describe('prefs', () => {
	const ev: Pick<NotifyEvent, 'kind' | 'spaceId' | 'assignees' | 'author'> = { kind: 'status_changed', spaceId: 's1', assignees: ['bob'], author: 'carol' };
	it('event list and muted spaces', () => {
		expect(wants(DEFAULT_PREFS, ev, 'bob')).toBe(true);
		expect(wants({ ...DEFAULT_PREFS, events: ['assigned'] }, ev, 'bob')).toBe(false);
		expect(wants({ ...DEFAULT_PREFS, mutedSpaces: ['s1'] }, ev, 'bob')).toBe(false);
	});
	it('only my items: assignee, author or directly targeted', () => {
		const p = { ...DEFAULT_PREFS, onlyMyItems: true, events: [...DEFAULT_PREFS.events, 'created' as const] };
		expect(wants(p, ev, 'Bob')).toBe(true);
		expect(wants(p, ev, 'carol')).toBe(true);
		expect(wants(p, ev, 'watcher')).toBe(false);
		expect(wants(p, { kind: 'mentioned', spaceId: 's1', assignees: [], targets: ['erin'] }, 'erin')).toBe(true);
		expect(wants(p, { kind: 'created', spaceId: 's1', assignees: [], targets: ['erin'] }, 'erin')).toBe(false);
	});
});

async function rows(userId: string) {
	return (await env.DB.prepare('select kind, burst_count, summary, read_at, actor_login from notifications where user_id = ?1 order by created_at').bind(userId).all<{
		kind: string;
		burst_count: number;
		summary: string;
		read_at: string | null;
		actor_login: string;
	}>()).results;
}

describe('notify (D1)', () => {
	it('writes rows for known users only, honours prefs, skips the actor, includes watchers', async () => {
		const actor = await signIn(uniq('act'));
		const bobLogin = uniq('bob');
		const bob = await signIn(bobLogin);
		const watcherLogin = uniq('wat');
		const watcher = await signIn(watcherLogin);
		const mutedLogin = uniq('mut');
		const muted = await signIn(mutedLogin);
		const sid = await seedSpace(actor.userId);
		const iid = uniq('I_');
		await env.DB.prepare('insert into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(watcher.userId, sid, iid).run();
		await env.DB.prepare("insert into notification_prefs (user_id, events, muted_spaces) values (?1, '[\"status_changed\"]', ?2)").bind(muted.userId, JSON.stringify([sid])).run();
		const actorLogin = (await env.DB.prepare('select login from users where id = ?1').bind(actor.userId).first<{ login: string }>())!.login;
		const pushes: string[] = [];
		const ev: NotifyEvent = {
			kind: 'status_changed',
			spaceId: sid,
			spaceKey: 'APP',
			issueId: iid,
			issueKey: 'APP-7',
			number: 7,
			actor: actorLogin,
			summary: 'moved APP-7 to Done',
			assignees: [bobLogin.toUpperCase(), actorLogin, mutedLogin, 'nobody-here'],
			author: null
		};
		const r = await notify(env, ev, { push: async (u) => (pushes.push(u), 1), access: async () => true });
		expect(r.inserted.sort()).toEqual([bob.userId, watcher.userId].sort());
		expect(await rows(actor.userId)).toEqual([]);
		expect(await rows(muted.userId)).toEqual([]);
		expect(await rows(bob.userId)).toMatchObject([{ kind: 'status_changed', burst_count: 1, summary: 'moved APP-7 to Done' }]);
		expect(pushes.sort()).toEqual([bob.userId, watcher.userId].sort());
	});

	it('REV-01: a watcher who can no longer read the issue gets nothing and loses the watch', async () => {
		const actor = await signIn(uniq('act'));
		const actorLogin = (await env.DB.prepare('select login from users where id = ?1').bind(actor.userId).first<{ login: string }>())!.login;
		const goneLogin = uniq('gone');
		const gone = await signIn(goneLogin, 'gho_gone');
		const keepLogin = uniq('keep');
		const keep = await signIn(keepLogin, 'gho_keep');
		const sid = await seedSpace(actor.userId);
		const iid = uniq('I_');
		for (const u of [gone, keep]) await env.DB.prepare('insert into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(u.userId, sid, iid).run();
		// The real check: each watcher's own token asks GitHub for the node.
		const gh = mockGitHub().graphql('WatchAccess', (c) => ({ node: c.kind === 'graphql' && c.variables.id === iid && tokens.at(-1) === 'gho_keep' ? { id: iid } : null }));
		const tokens: string[] = [];
		const inner = gh.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			tokens.push(new Request(input as RequestInfo, init).headers.get('authorization')?.replace(/^(bearer|token) /i, '') ?? '');
			return inner(input, init);
		});
		const ev = commentEvents({ spaceId: sid, spaceKey: 'APP', issueId: iid, key: 'APP-3', number: 3, assignees: [], author: null }, actorLogin, 'secret plans for the merger');
		const r = await notify(env, ev[0]!, { push: async () => 1 });
		expect(r.inserted).toEqual([keep.userId]);
		expect(await rows(gone.userId)).toEqual([]);
		const left = await env.DB.prepare('select user_id from watches where issue_node_id = ?1').bind(iid).all<{ user_id: string }>();
		expect(left.results.map((x) => x.user_id)).toEqual([keep.userId]);
		// No comment text in the stored summary.
		expect((await rows(keep.userId))[0]!.summary).toBe('commented on APP-3');
		expect(gh.gqlCalls('WatchAccess')).toHaveLength(2);
	});

	it('REV-12: 30 recipients cost a fixed number of D1 statements and at most MAX_PUSHES pushes', async () => {
		const { MAX_PUSHES } = await import('../src/notify');
		const actorLogin = uniq('act');
		const people: string[] = [];
		for (let i = 0; i < 30; i++) {
			const l = uniq('p');
			people.push(l);
			await signIn(l);
		}
		const sid = await seedSpace((await signIn(actorLogin)).userId);
		let statements = 0;
		const db = env.DB;
		const counted = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') return (stmts: D1PreparedStatement[]) => (statements++, target.batch(stmts));
				if (prop === 'prepare')
					return (sql: string) => {
						const st = target.prepare(sql);
						const wrap = (x: D1PreparedStatement): D1PreparedStatement =>
							new Proxy(x, {
								get(t, k) {
									if (k === 'bind') return (...a: unknown[]) => wrap(t.bind(...a));
									if (k === 'all' || k === 'first' || k === 'run' || k === 'raw') return (...a: unknown[]) => (statements++, (t[k] as (...b: unknown[]) => unknown).apply(t, a));
									const v = Reflect.get(t, k, t);
									return typeof v === 'function' ? v.bind(t) : v;
								}
							});
						return wrap(st);
					};
				const v = Reflect.get(target, prop, target);
				return typeof v === 'function' ? v.bind(target) : v;
			}
		});
		const pushes: string[] = [];
		const r = await notify(
			{ ...env, DB: counted } as typeof env,
			{ kind: 'sprint_started', spaceId: sid, issueId: uniq('SPR_'), issueKey: 'Sprint 9', actor: actorLogin, summary: 'started Sprint 9', targets: people },
			{ push: async (u) => (pushes.push(u), 1) }
		);
		expect(r.inserted).toHaveLength(30);
		expect(pushes.length).toBeLessThanOrEqual(MAX_PUSHES);
		expect(statements).toBeLessThanOrEqual(5);
	});

	it('folds repeats on the same item and kind within 60 seconds, then starts a new row', async () => {
		const actorLogin = uniq('act');
		await signIn(actorLogin);
		const bobLogin = uniq('bob');
		const bob = await signIn(bobLogin);
		const sid = await seedSpace(bob.userId);
		const iid = uniq('I_');
		const ev = (summary: string): NotifyEvent => ({ kind: 'status_changed', spaceId: sid, issueId: iid, issueKey: 'APP-1', actor: actorLogin, summary, assignees: [bobLogin] });
		const t0 = Date.UTC(2026, 11, 9, 8, 0, 0);
		const pushes: string[] = [];
		const push = async (u: string) => (pushes.push(u), 1);
		await notify(env, ev('moved to In Progress'), { now: t0, push });
		await env.DB.prepare('update notifications set read_at = ?1 where user_id = ?2').bind(new Date(t0).toISOString(), bob.userId).run();
		const r2 = await notify(env, ev('moved to In Review'), { now: t0 + 30_000, push });
		expect(r2.folded).toEqual([bob.userId]);
		await notify(env, ev('moved to Done'), { now: t0 + 80_000, push }); // 50 s after the last bump: still folds
		expect(await rows(bob.userId)).toMatchObject([{ burst_count: 3, summary: 'moved to Done', read_at: null }]);
		await notify(env, ev('moved to To Do'), { now: t0 + 200_000, push });
		const all = await rows(bob.userId);
		expect(all.map((x) => x.burst_count)).toEqual([3, 1]);
		// another kind on the same item is its own row
		await notify(env, { ...ev('commented'), kind: 'commented', summary: 'c' }, { now: t0 + 201_000, push: async () => 1 });
		expect((await rows(bob.userId)).length).toBe(3);
		expect(pushes.length).toBe(2); // folded repeats do not push again
	});

	it('sprint events go to the people with work in the sprint', async () => {
		const a = uniq('act');
		const pLogin = uniq('pp');
		const p = await signIn(pLogin);
		const sid = await seedSpace(p.userId);
		const r = await notify(env, sprintEvent(sid, 'APP', uniq('IT_'), 'Sprint 4', a, 'sprint_started', [pLogin, a]), { push: async () => 1 });
		expect(r.inserted).toEqual([p.userId]);
		expect(await rows(p.userId)).toMatchObject([{ kind: 'sprint_started', summary: 'started Sprint 4' }]);
	});

	it('drops gone push subscriptions and counts other failures', async () => {
		const { pushToUser } = await import('../src/notify');
		const u = await signIn(uniq('pu'));
		const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
		const raw = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
		const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		const vap = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
		const vpub = new Uint8Array((await crypto.subtle.exportKey('raw', vap.publicKey)) as ArrayBuffer);
		const vjwk = (await crypto.subtle.exportKey('jwk', vap.privateKey)) as JsonWebKey;
		const e2 = { ...env, VAPID_PUBLIC_KEY: b64(vpub), VAPID_PRIVATE_KEY: vjwk.d!, VAPID_SUBJECT: 'mailto:support@pizazoo.com' };
		for (const [id, ep] of [
			['s-ok', 'https://push.example/ok'],
			['s-gone', 'https://push.example/gone'],
			['s-err', 'https://push.example/err']
		])
			await env.DB.prepare('insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values (?1, ?2, ?3, ?4, ?5)')
				.bind(id + u.userId, u.userId, ep + u.userId, b64(raw), b64(crypto.getRandomValues(new Uint8Array(16))))
				.run();
		vi.stubGlobal('fetch', async (req: Request) => new Response(null, { status: req.url.includes('/ok') ? 201 : req.url.includes('/gone') ? 410 : 500 }));
		expect(await pushToUser(e2, u.userId, { title: 't', body: 'b', url: '/' })).toBe(1);
		const subs = (await env.DB.prepare('select id, failure_count, last_success_at from push_subscriptions where user_id = ?1 order by id').bind(u.userId).all<{ id: string; failure_count: number; last_success_at: string | null }>()).results;
		expect(subs.map((s) => [s.id.slice(2, s.id.indexOf(u.userId)), s.failure_count, !!s.last_success_at])).toEqual([
			['err', 1, false],
			['ok', 0, true]
		]);
	});
});

describe('handlers send notifications', () => {
	it('a comment notifies the assignee and the mentioned person', async () => {
		const alice = await signIn(uniq('ali'));
		const aliceLogin = (await env.DB.prepare('select login from users where id = ?1').bind(alice.userId).first<{ login: string }>())!.login;
		const bobLogin = uniq('bob');
		const bob = await signIn(bobLogin);
		const carolLogin = uniq('car');
		const carol = await signIn(carolLogin);
		const sid = await seedSpace(alice.userId);
		const gh = mockGitHub();
		const now = new Date().toISOString();
		gh.graphql('AddComment', {
			addComment: { commentEdge: { node: { id: 'IC_1', author: { login: aliceLogin, avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: now, updatedAt: now, viewerCanUpdate: true, viewerCanDelete: true } } }
		});
		gh.graphql('Space', { project: project(), issues: [issue(12)] });
		gh.graphql('NotifyIssue', { node: { id: 'I_12', number: 12, title: 'Login fails', author: { login: aliceLogin }, assignees: { nodes: [{ login: bobLogin }] }, repository: { id: 'R_1' } } });
		const res = await call('/api/items/I_12/comments', { method: 'POST', cookie: alice.cookie, body: json({ sid, body: `thoughts @${carolLogin}?` }) });
		expect(res.status).toBe(200);
		expect(await rows(bob.userId)).toMatchObject([{ kind: 'commented', actor_login: aliceLogin }]);
		expect(await rows(carol.userId)).toMatchObject([{ kind: 'mentioned' }]);
		expect(await rows(alice.userId)).toEqual([]);
		const list = (await (await call('/api/notifications', { cookie: bob.cookie })).json()) as { items: { spaceKey: string; number: number; issueKey: string }[] };
		expect(list.items[0]).toMatchObject({ spaceKey: 'APP', number: 12, issueKey: 'APP-12' });
	});

	it('a comment on an issue that is not in the named space sends no notices under that space (spoofing)', async () => {
		const mallory = await signIn(uniq('mal'));
		const malLogin = (await env.DB.prepare('select login from users where id = ?1').bind(mallory.userId).first<{ login: string }>())!.login;
		const victimLogin = uniq('vic');
		const victim = await signIn(victimLogin);
		const owner = await signIn(uniq('own'));
		const sid = await seedSpace(owner.userId);
		const gh = mockGitHub();
		const now = new Date().toISOString();
		gh.graphql('AddComment', {
			addComment: { commentEdge: { node: { id: 'IC_9', author: { login: malLogin, avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: now, updatedAt: now, viewerCanUpdate: true, viewerCanDelete: true } } }
		});
		// Mallory's own issue, readable but not in the space's Project; the space itself is not readable either.
		const outside = { ...issue(77), id: 'I_77', projectItems: { nodes: [] } };
		gh.graphql('Space', { project: project(), issues: [outside] }, { project: null, issues: [outside] });
		gh.graphql('NotifyIssue', { node: { id: 'I_77', number: 77, title: 'Mine', author: { login: malLogin }, assignees: { nodes: [] }, repository: { id: 'R_1' } } });
		for (let i = 0; i < 2; i++) {
			const res = await call('/api/items/I_77/comments', { method: 'POST', cookie: mallory.cookie, body: json({ sid, body: `urgent @${victimLogin}` }) });
			expect(res.status).toBe(200);
		}
		await new Promise((r) => setTimeout(r, 50));
		expect(await rows(victim.userId)).toEqual([]);
		expect(gh.gqlCalls('NotifyIssue')).toHaveLength(0);
	});

	it('GET /push/vapid-key returns the public key or null', async () => {
		const { cookie } = await signIn(uniq('v'));
		const d = (await (await call('/api/push/vapid-key', { cookie })).json()) as { publicKey: string | null };
		expect(d).toHaveProperty('publicKey');
	});
});
