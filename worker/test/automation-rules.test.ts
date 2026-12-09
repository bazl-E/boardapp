import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import type { AutomationRule } from '@boardapp/shared/automationRules';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { config, issue, itemsPage, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type RestCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());
beforeEach(async () => {
	await env.DB.batch([env.DB.prepare('delete from automation_rules'), env.DB.prepare('delete from automation_consent'), env.DB.prepare('delete from automation_log')]);
});

const rule = (p: Partial<AutomationRule>): AutomationRule => ({ id: 'r1', name: 'Rule', enabled: true, trigger: { event: 'created' }, condition: '', actions: [{ kind: 'comment', body: 'Hi' }], triggersOthers: false, ...p });
async function saveRules(sid: string, rules: AutomationRule[]) {
	await env.DB.prepare('insert into automation_rules (space_id, rules, updated_by, updated_at) values (?1, ?2, ?3, ?4)').bind(sid, JSON.stringify(rules), 'alice', new Date().toISOString()).run();
}
async function logOf(sid: string) {
	return (await env.DB.prepare('select event, outcome, detail from automation_log where space_id = ?1 order by id').bind(sid).all<{ event: string; outcome: string; detail: string }>()).results;
}
const rest = (gh: { calls: unknown[] }) => (gh.calls as RestCall[]).filter((c) => c.kind === 'rest').map((c) => `${c.method} ${c.path}`);

describe('automation rules: settings', () => {
	it('space admins save rules; everyone in the space reads them; others cannot save', async () => {
		const { cookie, userId } = await signIn('ar-admin');
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project(), issues: [] });
		const rules = [rule({ name: 'Thank reporters' })];
		const put = await call(`/api/spaces/${sid}/automation-rules`, { method: 'PUT', cookie, body: json({ rules }) });
		expect(put.status).toBe(200);
		const got = (await (await call(`/api/spaces/${sid}/automation-rules`, { cookie })).json()) as { rules: AutomationRule[]; updatedBy: string };
		expect(got.rules.map((r) => r.name)).toEqual(['Thank reporters']);
		expect(got.updatedBy).toBe('ar-admin');

		const writer = { ...project(), repositories: { nodes: [{ ...REPO, viewerPermission: 'WRITE' }] } };
		mockGitHub().graphql('Space', { project: writer, issues: [] });
		expect((await call(`/api/spaces/${sid}/automation-rules`, { method: 'PUT', cookie, body: json({ rules: [] }) })).status).toBe(403);
		mockGitHub().graphql('Space', { project: project(), issues: [] });
		expect((await call(`/api/spaces/${sid}/automation-rules`, { method: 'PUT', cookie, body: json({ rules: [rule({}), rule({})] }) })).status).toBe(400);
	});

	it('the dry run lists what a rule would change and changes nothing', async () => {
		const { cookie, userId } = await signIn('ar-dry');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1, { statusId: 'st_todo' }), issue(2, { statusId: 'st_done', state: 'CLOSED' })]));
		const r = rule({ condition: 'statusCategory != Done', actions: [{ kind: 'transition', statusId: 'st_prog' }, { kind: 'add_label', label: 'triage' }] });
		const res = await call(`/api/spaces/${sid}/automation-rules/dry-run`, { method: 'POST', cookie, body: json({ rule: r }) });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ checked: 2, matches: [{ key: 'APP-1', title: 'Issue 1', actions: ['move to In Progress', 'add the label triage'] }], problems: [] });
		expect(gh.ops().filter((o) => /Set|POST|PATCH/.test(o))).toEqual([]);
	});
});

describe('automation rules: app events run as the person who made the change', () => {
	it('status changed to Done with a matching condition: comment and label, logged', async () => {
		const { cookie, userId } = await signIn('ar-mover');
		const sid = await seedSpace(userId);
		await saveRules(sid, [
			rule({ id: 'done', name: 'Shipped', trigger: { event: 'status_changed', toStatus: 'st_done' }, condition: 'type = Task', actions: [{ kind: 'comment', body: 'Shipped, thanks' }, { kind: 'add_label', label: 'shipped' }] }),
			rule({ id: 'other', name: 'Other status', trigger: { event: 'status_changed', toStatus: 'st_prog' } })
		]);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] }, { project: project(), issues: [issue(1, { statusId: 'st_done', state: 'CLOSED' })] })
			.graphql('CloseAndSet', { state: { issue: { id: 'I_1', state: 'CLOSED' } }, set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1, { statusId: 'st_done', state: 'CLOSED' }) })
			.on('POST', '/repos/acme/web/issues/1/comments', { id: 1 })
			.on('POST', '/repos/acme/web/issues/1/labels', [{ name: 'shipped' }]);
		const res = await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'status', value: 'st_done' }) });
		expect(res.status).toBe(200);
		expect(rest(gh)).toEqual(['POST /repos/acme/web/issues/1/comments', 'POST /repos/acme/web/issues/1/labels']);
		const comment = (gh.calls as RestCall[]).find((c) => c.kind === 'rest' && c.path.endsWith('/comments'))!;
		expect((comment.body as { body: string }).body).toBe('Shipped, thanks\n\n_Posted by the automation rule "Shipped"._');
		expect(await logOf(sid)).toEqual([{ event: 'Rule "Shipped" on APP-1', outcome: 'done', detail: 'add a comment, add the label shipped as ar-mover (after status changed)' }]);
	});

	it('created, assigned, field changed and comment added each start their rules (set field, assign, transition)', async () => {
		const { cookie, userId } = await signIn('ar-events');
		const sid = await seedSpace(userId);
		await saveRules(sid, [
			rule({ id: 'c', name: 'On comment', trigger: { event: 'commented' }, actions: [{ kind: 'transition', statusId: 'st_prog' }] }),
			rule({ id: 'f', name: 'On priority', trigger: { event: 'field_changed', field: 'priority' }, actions: [{ kind: 'set_field', field: 'points', value: 3 }] })
		]);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('AddComment', { addComment: { commentEdge: { node: { id: 'IC_1', author: { login: 'ar-events', avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: 'now', updatedAt: 'now', viewerCanUpdate: true, viewerCanDelete: true } } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.graphql('Issue', { node: issue(1) });
		expect((await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'on it' }) })).status).toBe(200);
		const status = gh.gqlCalls('SetField').at(-1)!;
		expect(Object.values(status.variables)).toContainEqual({ singleSelectOptionId: 'st_prog' });
		expect((await logOf(sid)).map((l) => [l.event, l.outcome, l.detail])).toEqual([['Rule "On comment" on APP-1', 'done', 'move to In Progress as ar-events (after comment added)']]);

		const before = gh.gqlCalls('SetField').length;
		expect((await call('/api/items/I_1/fields', { method: 'PATCH', cookie, body: json({ sid, field: 'priority', value: null }) })).status).toBe(200);
		const after = gh.gqlCalls('SetField').slice(before);
		expect(after.some((c) => JSON.stringify(c.variables).includes('"number":3'))).toBe(true);
		expect((await logOf(sid)).at(-1)!.detail).toBe('set Story points to 3 as ar-events (after field changed)');
	});

	it('loop protection: rules that trigger each other stop when one would run twice, and the stop is logged', async () => {
		const { cookie, userId } = await signIn('ar-loop');
		const sid = await seedSpace(userId);
		await saveRules(sid, [
			rule({ id: 'a', name: 'Comment moves', triggersOthers: true, trigger: { event: 'commented' }, actions: [{ kind: 'transition', statusId: 'st_prog' }] }),
			rule({ id: 'b', name: 'Move comments', triggersOthers: true, trigger: { event: 'status_changed', toStatus: 'st_prog' }, actions: [{ kind: 'comment', body: 'Started' }] })
		]);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('AddComment', { addComment: { commentEdge: { node: { id: 'IC_2', author: { login: 'ar-loop', avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: 'now', updatedAt: 'now', viewerCanUpdate: true, viewerCanDelete: true } } } })
			.graphql('SetField', { set: { clientMutationId: null } })
			.on('POST', '/repos/acme/web/issues/1/comments', { id: 2 });
		expect((await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'go' }) })).status).toBe(200);
		// a moves, b comments once; b's comment would start a again: stopped.
		expect(gh.gqlCalls('SetField')).toHaveLength(1);
		expect(rest(gh)).toEqual(['POST /repos/acme/web/issues/1/comments']);
		expect((await logOf(sid)).map((l) => [l.event, l.outcome, l.detail])).toEqual([
			['Rule "Comment moves" on APP-1', 'done', 'move to In Progress as ar-loop (after comment added)'],
			['Rule "Move comments" on APP-1', 'done', 'add a comment as ar-loop (after status changed)'],
			['Rule "Comment moves" on APP-1', 'skipped', 'loop: this rule already ran in this chain (after comment added)']
		]);
	});

	it('a rule whose changes may not start others stops the chain at once', async () => {
		const { cookie, userId } = await signIn('ar-quiet');
		const sid = await seedSpace(userId);
		await saveRules(sid, [
			rule({ id: 'a', name: 'Comment moves', trigger: { event: 'commented' }, actions: [{ kind: 'transition', statusId: 'st_prog' }] }),
			rule({ id: 'b', name: 'Move comments', trigger: { event: 'status_changed' }, actions: [{ kind: 'comment', body: 'Started' }] })
		]);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' })] })
			.graphql('AddComment', { addComment: { commentEdge: { node: { id: 'IC_3', author: { login: 'ar-quiet', avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: 'now', updatedAt: 'now', viewerCanUpdate: true, viewerCanDelete: true } } } })
			.graphql('SetField', { set: { clientMutationId: null } });
		expect((await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'go' }) })).status).toBe(200);
		expect(rest(gh)).toEqual([]);
		expect((await logOf(sid)).at(-1)).toMatchObject({ outcome: 'skipped', detail: 'started by another rule that does not trigger others (after status changed)' });
	});

	it('assign and unassign actions, and a reader never causes writes', async () => {
		const { cookie, userId } = await signIn('ar-assign');
		const sid = await seedSpace(userId);
		await saveRules(sid, [rule({ id: 'a', name: 'Take it', trigger: { event: 'commented' }, actions: [{ kind: 'assign', to: '@actor' }] })]);
		const comment = { addComment: { commentEdge: { node: { id: 'IC_4', author: { login: 'ar-assign', avatarUrl: null }, body: 'x', bodyHTML: 'x', createdAt: 'now', updatedAt: 'now', viewerCanUpdate: true, viewerCanDelete: true } } } };
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.graphql('AddComment', comment)
			.on('PATCH', '/repos/acme/web/issues/1', { number: 1 });
		await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'mine' }) });
		const patch = (gh.calls as RestCall[]).find((c) => c.kind === 'rest' && c.method === 'PATCH')!;
		expect(patch.body).toEqual({ assignees: ['ar-assign'] });

		await env.DB.prepare('delete from automation_log where space_id = ?1').bind(sid).run();
		const reader = { ...project(), repositories: { nodes: [{ ...REPO, viewerPermission: 'READ' }] } };
		const gh2 = mockGitHub().graphql('Space', { project: reader, issues: [issue(1)] }).graphql('AddComment', comment);
		await call('/api/items/I_1/comments', { method: 'POST', cookie, body: json({ sid, body: 'mine' }) });
		expect(rest(gh2)).toEqual([]);
		expect(await logOf(sid)).toEqual([{ event: 'Rule "Take it" on APP-1', outcome: 'skipped', detail: 'ar-assign cannot write to acme/web' }]);
	});
});

describe('automation rules: GitHub events only through the consenting admin', () => {
	async function sign(body: string): Promise<string> {
		const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
		return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
	}
	async function deliver(payload: unknown) {
		const body = json(payload);
		return call('/api/webhooks/github', { method: 'POST', csrf: false, body, headers: { 'x-hub-signature-256': await sign(body), 'x-github-delivery': crypto.randomUUID(), 'x-github-event': 'pull_request' } });
	}
	const merged = { action: 'closed', repository: { full_name: 'acme/web' }, pull_request: { number: 7, title: 'Fix', body: 'Fixes #1', merged: true }, sender: { login: 'bob' } };

	it('nobody consented: a PR merged rule does nothing at all', async () => {
		const { userId } = await signIn('ar-pr-off');
		const sid = await seedSpace(userId);
		await saveRules(sid, [rule({ name: 'On merge', trigger: { event: 'pr_merged' }, actions: [{ kind: 'add_label', label: 'merged' }] })]);
		const gh = mockGitHub();
		expect((await deliver(merged)).status).toBe(202);
		expect(gh.calls).toEqual([]);
	});

	it('with consent, a PR merged rule runs as the consenting person (no PR status rule needed)', async () => {
		const { userId } = await signIn('ar-pr');
		const sid = await seedSpace(userId);
		const at = new Date().toISOString();
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, 'ar-pr', at).run();
		const base = config();
		const cfg: SpaceConfig = { ...base, automation: { prOpened: null, prMerged: null, actor: { login: 'ar-pr', consentedAt: at } } };
		await saveRules(sid, [rule({ name: 'On merge', trigger: { event: 'pr_merged' }, actions: [{ kind: 'add_label', label: 'merged' }] })]);
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] }, { project: project({ config: cfg }), issues: [issue(1)] })
			.graphql('IssueIdByNumber', { repository: { issue: { id: 'I_1' } } })
			.on('POST', '/repos/acme/web/issues/1/labels', [{ name: 'merged' }]);
		expect((await deliver(merged)).status).toBe(202);
		expect(rest(gh)).toEqual(['POST /repos/acme/web/issues/1/labels']);
		expect(await logOf(sid)).toEqual([{ event: 'Rule "On merge" on APP-1', outcome: 'done', detail: 'add the label merged as ar-pr (GitHub events) (after pull request merged)' }]);
	});
});
