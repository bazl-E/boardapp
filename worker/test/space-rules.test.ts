import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_RECIPIENTS, ruleRecipients } from '@boardapp/shared/notifyRules';
import '../src/index';
import { createdEvent, notify, type NotifyEvent } from '../src/notify';
import { project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());
const uniq = (p: string) => `${p}${Math.floor(Math.random() * 1e8)}`;

async function inbox(userId: string) {
	return (await env.DB.prepare('select kind, summary from notifications where user_id = ?1 order by created_at').bind(userId).all<{ kind: string; summary: string }>()).results;
}

async function setRules(sid: string, rules: Record<string, unknown>, admins: string[] = []) {
	await env.DB.prepare('insert into space_notification_rules (space_id, rules, admins) values (?1, ?2, ?3) on conflict (space_id) do update set rules = excluded.rules, admins = excluded.admins')
		.bind(sid, JSON.stringify(rules), JSON.stringify(admins))
		.run();
}

describe('rule recipients', () => {
	it('picks assignees, reporter, watchers, admins and named people, lowercased and deduped', () => {
		const facts = { assignees: ['Bob'], author: 'carol', watchers: ['dave', 'bob'], admins: ['Erin'] };
		expect(ruleRecipients(undefined, facts)).toEqual([]);
		expect(ruleRecipients(NO_RECIPIENTS, facts)).toEqual([]);
		expect(ruleRecipients({ ...NO_RECIPIENTS, assignee: true, watchers: true }, facts).sort()).toEqual(['bob', 'dave']);
		expect(ruleRecipients({ ...NO_RECIPIENTS, reporter: true, admins: true, users: ['Fay'] }, facts).sort()).toEqual(['carol', 'erin', 'fay']);
	});
});

describe('notification rules routes', () => {
	it('admins save rules (with an admin snapshot from GitHub); others are refused; everyone in the space can read them', async () => {
		const admin = await signIn(uniq('adm'));
		const sid = await seedSpace(admin.userId);
		const adminProject = { ...project(), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'ADMIN' }] } };
		mockGitHub()
			.graphql('Space', { project: adminProject, issues: [] })
			.on('GET', /^\/repos\/acme\/web\/collaborators\?permission=admin/, [{ login: 'lead-one' }, { login: 'Lead-Two' }]);
		const rules = { commented: { assignee: false, reporter: true, watchers: false, admins: true, users: ['Pat-Q'] } };
		const res = await call(`/api/spaces/${sid}/notification-rules`, { method: 'PUT', cookie: admin.cookie, body: json({ rules }) });
		expect(res.status).toBe(200);
		const saved = (await res.json()) as { rules: Record<string, { users: string[] }>; admins: string[] };
		expect(saved.rules.commented!.users).toEqual(['pat-q']);
		expect(saved.admins).toEqual(expect.arrayContaining(['lead-one', 'Lead-Two']));
		// Unknown events and bad logins are refused by the contract.
		expect((await call(`/api/spaces/${sid}/notification-rules`, { method: 'PUT', cookie: admin.cookie, body: json({ rules: { exploded: rules.commented } }) })).status).toBe(400);
		expect((await call(`/api/spaces/${sid}/notification-rules`, { method: 'PUT', cookie: admin.cookie, body: json({ rules: { commented: { ...rules.commented, users: ['no spaces'] } } }) })).status).toBe(400);

		const writer = await signIn(uniq('wr'));
		const writeProject = { ...project(), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'WRITE' }] } };
		mockGitHub().graphql('Space', { project: writeProject, issues: [] });
		expect((await call(`/api/spaces/${sid}/notification-rules`, { method: 'PUT', cookie: writer.cookie, body: json({ rules }) })).status).toBe(403);
		const read = (await (await call(`/api/spaces/${sid}/notification-rules`, { cookie: writer.cookie })).json()) as { rules: unknown; updatedBy: string };
		expect(read).toMatchObject({ rules: { commented: { reporter: true, admins: true, users: ['pat-q'] } }, updatedBy: expect.stringMatching(/^adm/) });
	});
});

describe('rules in notify', () => {
	it('adds admins and named people to comment notifications, on top of the usual audience, minus the actor', async () => {
		const actor = uniq('act');
		await signIn(actor);
		const assigneeLogin = uniq('as');
		const assignee = await signIn(assigneeLogin);
		const adminLogin = uniq('ad');
		const admin = await signIn(adminLogin);
		const namedLogin = uniq('nm');
		const named = await signIn(namedLogin);
		const outsiderLogin = uniq('out');
		const outsider = await signIn(outsiderLogin);
		const sid = await seedSpace(admin.userId);
		await setRules(sid, { commented: { assignee: false, reporter: false, watchers: false, admins: true, users: [namedLogin, outsiderLogin, actor] } }, [adminLogin, actor]);
		const iid = uniq('I_');
		const ev: NotifyEvent = { kind: 'commented', spaceId: sid, spaceKey: 'APP', issueId: iid, issueKey: 'APP-9', number: 9, actor, summary: 'commented on APP-9', assignees: [assigneeLogin], author: null };
		// The outsider cannot read the issue on GitHub: a rule never reveals it to them.
		await notify(env, ev, { push: async () => 0, access: async (uid) => uid !== outsider.userId });
		expect(await inbox(assignee.userId)).toHaveLength(1);
		expect(await inbox(admin.userId)).toHaveLength(1);
		expect(await inbox(named.userId)).toHaveLength(1);
		expect(await inbox(outsider.userId)).toHaveLength(0);
	});

	it('personal preferences still decide (muted space, event turned off)', async () => {
		const actor = uniq('act');
		const mutedLogin = uniq('mu');
		const muted = await signIn(mutedLogin);
		const offLogin = uniq('off');
		const off = await signIn(offLogin);
		const sid = await seedSpace(muted.userId);
		await env.DB.prepare("insert into notification_prefs (user_id, muted_spaces) values (?1, ?2)").bind(muted.userId, JSON.stringify([sid])).run();
		await env.DB.prepare("insert into notification_prefs (user_id, events) values (?1, '[\"assigned\"]')").bind(off.userId).run();
		await setRules(sid, { status_changed: { assignee: false, reporter: false, watchers: false, admins: false, users: [mutedLogin, offLogin] } });
		await notify(env, { kind: 'status_changed', spaceId: sid, issueId: uniq('I_'), issueKey: 'APP-2', actor, summary: 'moved APP-2 to Done' }, { push: async () => 0, access: async () => true });
		expect(await inbox(muted.userId)).toHaveLength(0);
		expect(await inbox(off.userId)).toHaveLength(0);
	});

	it('a "created" rule announces new items to watchers of nothing but the rule; without a rule nobody hears', async () => {
		const actor = uniq('act');
		const pmLogin = uniq('pm');
		const pm = await signIn(pmLogin);
		await env.DB.prepare("insert into notification_prefs (user_id, events) values (?1, '[\"created\"]')").bind(pm.userId).run();
		const sid = await seedSpace(pm.userId);
		const f = { spaceId: sid, spaceKey: 'APP', issueId: uniq('I_'), key: 'APP-30', number: 30, assignees: [], author: actor, title: 'New login page' };
		await notify(env, createdEvent(f, actor), { push: async () => 0, access: async () => true });
		expect(await inbox(pm.userId)).toHaveLength(0);
		await setRules(sid, { created: { assignee: false, reporter: false, watchers: false, admins: false, users: [pmLogin] } });
		await notify(env, createdEvent({ ...f, issueId: uniq('I_') }, actor), { push: async () => 0, access: async () => true });
		expect(await inbox(pm.userId)).toEqual([{ kind: 'created', summary: 'created APP-30: New login page' }]);
	});

	it('a watchers rule reaches watchers on targeted events (assigned), still access-checked', async () => {
		const actor = uniq('act');
		const wLogin = uniq('w');
		const w = await signIn(wLogin);
		const sid = await seedSpace(w.userId);
		const iid = uniq('I_');
		await env.DB.prepare('insert into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(w.userId, sid, iid).run();
		const ev: NotifyEvent = { kind: 'assigned', spaceId: sid, issueId: iid, issueKey: 'APP-3', actor, summary: 'assigned you APP-3', targets: ['someone-else'], assignees: ['someone-else'] };
		await notify(env, ev, { push: async () => 0, access: async () => true });
		expect(await inbox(w.userId)).toHaveLength(0);
		await setRules(sid, { assigned: { assignee: false, reporter: false, watchers: true, admins: false, users: [] } });
		await notify(env, { ...ev, issueId: iid }, { now: Date.now() + 120_000, push: async () => 0, access: async () => true });
		expect(await inbox(w.userId)).toHaveLength(1);
	});
});
