import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '../../src/index';
import { APPROVAL_TTL_MS, canonical, plain, takeApproval } from '../../src/mcp/approvals';
import { getGrant } from '../../src/mcp/grants';
import { canRemove, grantLimiter } from '../../src/mcp/server';
import { TOOLS } from '../../src/mcp/tools';
import { issue, project, seedSpace } from '../fixtures';
import { mockGitHub, signIn } from '../helpers';
import { answer, approvalOf, callTool, connect, errCode, rpc, send, type Connected } from './harness';

let c: Connected;
let sid: string;
beforeEach(() => grantLimiter.reset());
afterEach(() => vi.unstubAllGlobals());

const issues = [issue(1), issue(2), issue(3)];
function github() {
	return mockGitHub().graphql('Space', { project: project(), issues }).graphql('DeleteIssue', { deleteIssue: { repository: { id: 'R_1' } } });
}
async function start(o: Parameters<typeof connect>[0] = { scopes: ['admin'] }) {
	c = await connect(o);
	sid = await seedSpace(c.userId);
	return github();
}
const deletes = (gh: ReturnType<typeof mockGitHub>) => gh.ops().filter((o) => o === 'DeleteIssue').length;
const del = (args: Record<string, unknown> = {}, token = c.accessToken) => callTool(token, 'delete_item', { sid, iid: 'I_1', ...args });
const inChat = () => env.DB.prepare("update mcp_grants set approvals = 'chat' where id = ?1").bind(c.grantId).run();

describe('MCP approvals: approving in the browser (default)', () => {
	it('the first call changes nothing, names the exact target, and confirm: true decides nothing', async () => {
		const gh = await start();
		for (const args of [{}, { confirm: true }]) {
			const r = await del(args);
			expect(errCode(r)).toBe('ok');
			const res = r.structuredContent!.result as { preview: boolean; approval: string; approveUrl: string; wouldChange: unknown };
			expect(res.preview).toBe(true);
			expect(res.approveUrl).toBe(`http://localhost:8787/oauth/approve/${res.approval}`);
			expect(JSON.stringify(res.wouldChange)).toContain('APP-1 Issue 1');
		}
		expect(deletes(gh)).toBe(0);
	});

	it('the approval id alone is not enough: the person has to approve on the page', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		const early = await del({ approval });
		expect((early.structuredContent!.result as { preview: boolean }).preview).toBe(true);
		expect(approvalOf(early).approval).toBe(approval);
		expect(deletes(gh)).toBe(0);

		expect(await (await answer(c.cookie, approval)).text()).toContain('Approved');
		expect(errCode(await del({ approval }))).toBe('ok');
		expect(deletes(gh)).toBe(1);
	});

	it('works once', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		await answer(c.cookie, approval);
		const both = await Promise.all([del({ approval }), del({ approval })]);
		expect(both.map(errCode).sort()).toEqual(['approval_used', 'ok']);
		expect(errCode(await del({ approval }))).toBe('approval_used');
		// Without the id it is a new question, not a second delete.
		expect(approvalOf(await del()).approval).not.toBe(approval);
		expect(deletes(gh)).toBe(1);
	});

	it('is refused for another target, another tool, another connection and another person', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		await answer(c.cookie, approval);
		expect(errCode(await del({ iid: 'I_2', approval }))).toBe('approval_mismatch');
		expect(errCode(await callTool(c.accessToken, 'archive_item', { sid, iid: 'I_1', approval }))).toBe('approval_mismatch');
		const other = await connect({ scopes: ['admin'], login: 'mallory' });
		const gh2 = github();
		expect(errCode(await del({ approval }, other.accessToken))).toBe('approval_invalid');
		// Another connection of the same person, and a connection id with another person: neither may use it.
		const d = TOOLS.find((t) => t.name === 'delete_item')!;
		const mine = (await getGrant(env, c.grantId))!;
		for (const g of [{ ...mine, id: other.grantId }, { ...mine, user_id: other.userId }]) expect(await takeApproval(env, g, d, { sid, iid: 'I_1', approval })).toMatchObject({ ok: false, code: 'approval_invalid' });
		expect(errCode(await del({ approval: 'A'.repeat(32) }))).toBe('approval_invalid');
		expect(deletes(gh) + deletes(gh2)).toBe(0);
		// The right call still works afterwards.
		expect(errCode(await del({ approval }))).toBe('ok');
		expect(deletes(gh2)).toBe(1);
	});

	it('expires, before and after it was approved', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		const past = () => env.DB.prepare('update mcp_approvals set expires_at = ?1 where id = ?2').bind(new Date(Date.now() - 1000).toISOString(), approval).run();
		const row = await env.DB.prepare('select expires_at as e from mcp_approvals where id = ?1').bind(approval).first<{ e: string }>();
		expect(Date.parse(row!.e) - Date.now()).toBeLessThanOrEqual(APPROVAL_TTL_MS);
		await answer(c.cookie, approval);
		await past();
		expect(errCode(await del({ approval }))).toBe('approval_expired');
		const { approval: second } = approvalOf(await del());
		expect(second).not.toBe(approval);
		await env.DB.prepare('update mcp_approvals set expires_at = ?1').bind(new Date(Date.now() - 1000).toISOString()).run();
		expect((await send(`/oauth/approve/${second}`, { headers: { cookie: c.cookie } })).status).toBe(410);
		expect(deletes(gh)).toBe(0);
	});

	it('a declined change is refused with the reason', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		expect(await (await answer(c.cookie, approval, 'decline')).text()).toContain('Nothing was changed');
		expect(errCode(await del({ approval }))).toBe('approval_declined');
		expect(deletes(gh)).toBe(0);
	});

	it('a bulk change is bound to every item in it', async () => {
		await start();
		const ops = (ids: string[]) => ({ sid, body: { sid, ops: ids.map((itemId) => ({ op: 'transfer', itemId, toSid: sid, repoId: 'R_1' })) } });
		const first = await callTool(c.accessToken, 'batch_update', ops(['I_1', 'I_2']));
		expect(JSON.stringify(first.structuredContent)).toMatch(/APP-1 Issue 1.*APP-2 Issue 2/);
		const { approval } = approvalOf(first);
		await answer(c.cookie, approval);
		expect(errCode(await callTool(c.accessToken, 'batch_update', { ...ops(['I_1', 'I_2', 'I_3']), approval }))).toBe('approval_mismatch');
	});

	it('one approval covers the steps of one merge, each once', async () => {
		await start({ scopes: ['write'] });
		const merge = (step: number, extra: Record<string, unknown> = {}, mergeIds = ['I_2']) => callTool(c.accessToken, 'merge_items', { sid, body: { keepId: 'I_1', mergeIds, step }, ...extra });
		const { approval } = approvalOf(await merge(0));
		await answer(c.cookie, approval);
		const went = (r: Awaited<ReturnType<typeof merge>>) => !errCode(r).startsWith('approval_') && (r.structuredContent?.result as { preview?: boolean } | undefined)?.preview !== true;
		expect(went(await merge(0, { approval }))).toBe(true);
		expect(went(await merge(1, { approval }))).toBe(true);
		expect(errCode(await merge(1, { approval }))).toBe('approval_used');
		expect(errCode(await merge(2, { approval }, ['I_2', 'I_3']))).toBe('approval_mismatch');
	});
});

describe('MCP approvals: the page', () => {
	it('needs the right signed-in person and a form this page made', async () => {
		const gh = await start();
		const { approval } = approvalOf(await del());
		const path = `/oauth/approve/${approval}`;
		const post = (cookie: string, body: Record<string, string>) => send(path, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

		const out = await send(path);
		expect(out.status).toBe(302);
		expect(out.headers.get('location')).toBe(`/api/auth/login?next=${encodeURIComponent(path)}`);
		// The assistant's own access token opens nothing here.
		expect((await send(path, { headers: { authorization: `Bearer ${c.accessToken}` } })).status).toBe(302);
		expect((await post('', { action: 'approve' })).status).toBe(403);

		const { cookie: mallory } = await signIn('mallory');
		const theirs = await send(path, { headers: { cookie: mallory } });
		expect(theirs.status).toBe(404);
		expect(await theirs.text()).not.toContain('Issue 1');

		expect((await post(c.cookie, { action: 'approve' })).status).toBe(403);
		const own = approvalOf(await del({ iid: 'I_2' })).approval;
		const otherForm = /name="csrf" value="([^"]+)"/.exec(await (await send(`/oauth/approve/${own}`, { headers: { cookie: c.cookie } })).text())![1]!;
		expect((await post(c.cookie, { action: 'approve', csrf: otherForm })).status).toBe(403);
		expect((await send(path, { method: 'POST', headers: { cookie: c.cookie, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=approve' })).status).toBe(403);
		expect(approvalOf(await del({ approval })).approval).toBe(approval);
		expect(deletes(gh)).toBe(0);
	});

	it('shows the target and escapes what people wrote', async () => {
		await start();
		mockGitHub().graphql('Space', { project: project(), issues: [{ ...issue(1), title: '<img src=x onerror=alert(1)> \u202egnp.exe' }] });
		const { approval } = approvalOf(await del());
		const res = await send(`/oauth/approve/${approval}`, { headers: { cookie: c.cookie } });
		const html = await res.text();
		expect(html).toContain('APP-1 &lt;img src=x onerror=alert(1)&gt; gnp.exe');
		expect(html).toContain('Test AI');
		expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
		expect(res.headers.get('cache-control')).toBe('no-store');
	});

	it('stops working when the connection is revoked', async () => {
		await start();
		const { approval } = approvalOf(await del());
		await send(`/api/mcp/grants/${c.grantId}/revoke`, { method: 'POST', headers: { cookie: c.cookie, 'x-boardapp': '1' } });
		expect((await send(`/oauth/approve/${approval}`, { headers: { cookie: c.cookie } })).status).toBe(404);
	});
});

describe('MCP approvals: clients that open links for the person (URL elicitation)', () => {
	const initialize = (elicitation: unknown) => rpc(c.accessToken, 'initialize', { protocolVersion: '2025-11-25', capabilities: elicitation ? { elicitation } : {}, clientInfo: { name: 't', version: '1' } });

	it('get the page as an elicitation, and the same call repeated runs once after the approval', async () => {
		const gh = await start();
		expect((await initialize({ url: {} })).status).toBe(200);
		const res = (await (await rpc(c.accessToken, 'tools/call', { name: 'delete_item', arguments: { sid, iid: 'I_1' } })).json()) as { error: { code: number; data: { elicitations: { mode: string; url: string; elicitationId: string }[] } } };
		expect(res.error.code).toBe(-32042);
		const e = res.error.data.elicitations[0]!;
		expect(e).toMatchObject({ mode: 'url', url: `http://localhost:8787/oauth/approve/${e.elicitationId}` });
		expect(deletes(gh)).toBe(0);
		await answer(c.cookie, e.elicitationId);
		expect(errCode(await del({ iid: 'I_2' }))).toBe('rpc_-32042');
		expect(errCode(await del())).toBe('ok');
		expect(errCode(await del())).toBe('rpc_-32042');
		expect(deletes(gh)).toBe(1);
	});

	it('a client without it, or with forms only, gets the link in the answer', async () => {
		await start();
		await initialize({ url: {} });
		await initialize({ form: {} });
		expect(approvalOf(await del()).approveUrl).toContain('/oauth/approve/');
	});
});

describe('MCP approvals: approving in the chat', () => {
	it('the id from the preview is enough, for that exact call, once', async () => {
		const gh = await start();
		await inChat();
		const first = await del();
		expect(approvalOf(first).approveUrl).toBeUndefined();
		const { approval } = approvalOf(first);
		expect(errCode(await del({ iid: 'I_2', approval }))).toBe('approval_mismatch');
		expect((((await del({ confirm: true })).structuredContent!.result as { preview: boolean })).preview).toBe(true);
		expect(errCode(await del({ approval }))).toBe('ok');
		expect(errCode(await del({ approval }))).toBe('approval_used');
		expect(deletes(gh)).toBe(1);
	});

	it('is picked on the consent screen; anything but "chat" means the browser', async () => {
		const mode = async (approvals?: string) => {
			const x = await connect({ approvals });
			return (await env.DB.prepare('select approvals as a from mcp_grants where id = ?1').bind(x.grantId).first<{ a: string }>())!.a;
		};
		expect([await mode(), await mode('browser'), await mode('nonsense'), await mode('chat')]).toEqual(['browser', 'browser', 'browser', 'chat']);
	});

	it('only the signed-in person can change where they approve', async () => {
		await start();
		const set = (headers: Record<string, string>, mode: string) => send(`/api/mcp/grants/${c.grantId}/approvals`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ mode }) });
		const mode = async () => (await env.DB.prepare('select approvals as a from mcp_grants where id = ?1').bind(c.grantId).first<{ a: string }>())!.a;
		expect(await mode()).toBe('browser');
		expect((await set({ cookie: c.cookie }, 'chat')).status).toBe(403);
		expect((await set({ authorization: `Bearer ${c.accessToken}`, 'x-boardapp': '1' }, 'chat')).status).toBe(401);
		const { cookie: mallory } = await signIn('mallory');
		expect((await set({ cookie: mallory, 'x-boardapp': '1' }, 'chat')).status).toBe(404);
		expect((await set({ cookie: c.cookie, 'x-boardapp': '1' }, 'never')).status).toBe(400);
		expect(await mode()).toBe('browser');
		expect((await set({ cookie: c.cookie, 'x-boardapp': '1' }, 'chat')).status).toBe(200);
		expect(await mode()).toBe('chat');
		const list = (await (await send('/api/mcp/grants', { headers: { cookie: c.cookie } })).json()) as { grants: { approvals: string }[] };
		expect(list.grants[0]!.approvals).toBe('chat');
	});
});

describe('MCP approvals: what needs one', () => {
	it('every tool on a DELETE route needs one, apart from restoring and taking off your own star, vote, reaction or watch', () => {
		const free = TOOLS.filter((d) => d.route.startsWith('DELETE ') && !canRemove(d)).map((d) => d.name);
		expect(free.sort()).toEqual(['restore_item', 'unreact_comment', 'unstar', 'unvote_item', 'unwatch_item']);
		for (const d of TOOLS) if (/^(delete|remove|archive|merge|transfer|complete)_/.test(d.name)) expect(canRemove(d), d.name).toBe(true);
	});

	it('settings: dropping a repository or a board asks, adding or renaming does not', async () => {
		const gh = await start();
		await env.DB.prepare("insert or ignore into space_repos (space_id, repo_node_id, repo_full_name) values (?1, 'R_1', 'acme/web')").bind(sid).run();
		const asks = async (name: string, body: unknown) => ((await callTool(c.accessToken, name, { sid, body })).structuredContent?.result as { preview?: boolean } | undefined)?.preview === true;
		const space = (await callTool(c.accessToken, 'get_space', { sid })).structuredContent!.result as { repos: { id: string }[]; config: { rev: number; boards: { id: string }[] } };
		const repoIds = space.repos.map((r) => r.id);
		expect(repoIds.length).toBeGreaterThan(0);
		expect(await asks('set_space_repos', { repoIds: ['R_new'] })).toBe(true);
		expect(await asks('set_space_repos', { repoIds: [...repoIds, 'R_new'] })).toBe(false);
		expect(space.config.boards.length).toBeGreaterThan(0);
		expect(await asks('update_space_config', { rev: space.config.rev, patch: { boards: [] } })).toBe(true);
		expect(await asks('update_space_config', { rev: space.config.rev, patch: { defaultRepo: 'R_1' } })).toBe(false);
		expect(gh.ops()).not.toContain('UnlinkRepo');
	});

	it('used and expired requests, with the titles in them, are deleted by the daily cleanup; the call log has no values', async () => {
		await start();
		await del();
		await env.DB.prepare('update mcp_approvals set expires_at = ?1').bind(new Date(Date.now() - 1000).toISOString()).run();
		const { approval } = approvalOf(await del({ iid: 'I_2' }));
		await cleanup(env);
		const left = (await env.DB.prepare('select id from mcp_approvals').all<{ id: string }>()).results.map((r) => r.id);
		expect(left).toEqual([approval]);
		const audit = await env.DB.prepare('select summary, result from mcp_audit where grant_id = ?1').bind(c.grantId).all<{ summary: string; result: string }>();
		expect(audit.results.every((a) => a.result === 'preview')).toBe(true);
		expect(JSON.stringify(audit.results)).not.toMatch(new RegExp(`Issue 1|${approval}`));
	});

	it('canonical text ignores key order, plain text drops disguising characters', () => {
		expect(canonical({ b: [1, { d: 1, c: 2 }], a: undefined })).toBe(canonical({ b: [1, { c: 2, d: 1 }] }));
		expect(canonical({ a: ['1'] })).not.toBe(canonical({ a: [1] }));
		expect(plain('a\u202eb\u200bc\nd')).toBe('abc d');
	});
});
