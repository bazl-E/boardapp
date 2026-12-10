import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { grantLimiter } from '../../src/mcp/server';
import { TOOLS } from '../../src/mcp/tools';
import { issue, project, seedSpace } from '../fixtures';
import { mockGitHub } from '../helpers';
import { callTool, connect, errCode, GRANT_GH_TOKEN, rpc } from './harness';

/**
 * End to end through the real `/mcp` endpoint: a connection made with the real OAuth flow (register, consent,
 * GitHub authorization, code exchange: harness.connect), then JSON-RPC `tools/list` and `tools/call` with its
 * bearer token. Only GitHub is mocked. Calls a sample of the tools added for full app coverage and checks the
 * D1 effects, the audit log and that nothing secret comes back.
 */

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => grantLimiter.reset());

const result = (r: Awaited<ReturnType<typeof callTool>>) => r.structuredContent!.result as Record<string, unknown>;

describe('MCP end to end: new tools through /mcp with a test grant', () => {
	it('tools/list announces every tool with its annotations', async () => {
		const c = await connect({ scopes: ['admin'] });
		const res = await rpc(c.accessToken, 'tools/list');
		expect(res.status).toBe(200);
		const tools = ((await res.json()) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[] } }).result.tools;
		expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
		for (const d of TOOLS) {
			const t = tools.find((x) => x.name === d.name)!;
			expect([t.annotations.readOnlyHint, t.annotations.destructiveHint], d.name).toEqual([d.scope === 'read', !!d.destructive || !!d.destructiveWhen]);
		}
	});

	it('a write connection stars, saves filters and dashboards, sets preferences, and reads history and rules', async () => {
		const c = await connect({ scopes: ['read', 'write'] });
		const sid = await seedSpace(c.userId);
		const gh = mockGitHub()
			.on('GET', '/user/orgs?per_page=100', [{ login: 'acme', avatar_url: null }])
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_todo' })] });

		// Who am I (the connection's own GitHub token is used, never shown).
		const me = await callTool(c.accessToken, 'get_me');
		expect(errCode(me), JSON.stringify(me.structuredContent)).toBe('ok');
		expect(result(me)).toMatchObject({ orgs: [{ login: 'acme' }] });

		// Stars.
		expect(errCode(await callTool(c.accessToken, 'star', { sid, body: { kind: 'space', targetId: sid, title: 'Board' } }))).toBe('ok');
		expect(errCode(await callTool(c.accessToken, 'star', { sid, body: { kind: 'item', targetId: 'I_1', key: 'APP-1', title: 'Issue 1' } }))).toBe('ok');
		const stars = result(await callTool(c.accessToken, 'list_stars'));
		expect((stars.stars as { targetId: string }[]).map((s) => s.targetId).sort()).toEqual(['I_1', sid].sort());
		expect(errCode(await callTool(c.accessToken, 'unstar', { sid, body: { kind: 'item', targetId: 'I_1' } }))).toBe('ok');

		// Saved filters: create, change, delete (delete needs confirm).
		const created = await callTool(c.accessToken, 'create_saved_filter', { body: { name: 'My bugs', query: 'type = Bug', spaceId: sid } });
		expect(errCode(created), JSON.stringify(created.structuredContent)).toBe('ok');
		const fid = result(created).id as string;
		expect(errCode(await callTool(c.accessToken, 'update_saved_filter', { body: { id: fid, description: 'Open bugs' } }))).toBe('ok');
		const preview = await callTool(c.accessToken, 'delete_saved_filter', { body: { id: fid } });
		expect((result(preview) as { preview: boolean }).preview).toBe(true);
		expect(await env.DB.prepare('select 1 as x from saved_filters where id = ?1').bind(fid).first()).not.toBeNull();
		expect(errCode(await callTool(c.accessToken, 'delete_saved_filter', { body: { id: fid }, confirm: true }))).toBe('ok');
		expect(await env.DB.prepare('select 1 as x from saved_filters where id = ?1').bind(fid).first()).toBeNull();

		// A private dashboard: save, list, delete.
		const dash = { id: 'mine', name: 'My view', widgets: [{ id: 'w1', kind: 'burndown', w: 2 }] };
		expect(errCode(await callTool(c.accessToken, 'save_dashboard', { sid, did: 'mine', body: dash }))).toBe('ok');
		const dl = result(await callTool(c.accessToken, 'dashboard_list', { sid }));
		expect(dl.dashboards).toContainEqual({ id: 'mine', name: { untrusted_text: 'My view' }, shared: false, widgets: 1, widgetKinds: ['burndown'] });
		expect(errCode(await callTool(c.accessToken, 'delete_dashboard', { sid, did: 'mine', confirm: true }))).toBe('ok');
		expect(await env.DB.prepare('select 1 as x from dashboards where id = ?1 and user_id = ?2').bind('mine', c.userId).first()).toBeNull();

		// Notification preferences round trip; notification rules and templates read.
		const prefs = { pushEnabled: false, events: ['assigned'], mutedSpaces: [sid], onlyMyItems: true };
		expect(errCode(await callTool(c.accessToken, 'set_notification_prefs', { body: prefs }))).toBe('ok');
		// githubChanges was left out, so it keeps its default (on).
		expect(result(await callTool(c.accessToken, 'get_notification_prefs'))).toEqual({ ...prefs, githubChanges: true });
		const rules = await callTool(c.accessToken, 'get_notification_rules', { sid });
		expect(errCode(rules), JSON.stringify(rules.structuredContent)).toBe('ok');
		expect(result(rules)).toMatchObject({ rules: {}, updatedBy: null });
		const tpl = result(await callTool(c.accessToken, 'list_space_templates'));
		expect((tpl.templates as { id: string }[]).some((t) => t.id === 'builtin:scrum')).toBe(true);

		// A write connection cannot use the admin ones.
		expect(errCode(await callTool(c.accessToken, 'set_notification_rules', { sid, body: { rules: {} } }))).toBe('insufficient_scope');
		expect(errCode(await callTool(c.accessToken, 'delete_space', { sid, confirm: true }))).toBe('insufficient_scope');

		// Nothing was written to GitHub, and the audit log has one row per call with ids and field names only.
		expect(gh.calls.filter((x) => (x.kind === 'graphql' ? /^\s*mutation/.test(x.query) : x.method !== 'GET'))).toEqual([]);
		const audit = await env.DB.prepare('select tool, summary, result from mcp_audit where grant_id = ?1 order by id').bind(c.grantId).all<{ tool: string; summary: string; result: string }>();
		const tools = audit.results.map((a) => `${a.tool}:${a.result}`);
		expect(tools).toContain('star:ok');
		expect(tools).toContain('delete_saved_filter:preview');
		expect(tools).toContain('delete_saved_filter:ok');
		const auditText = JSON.stringify(audit.results);
		for (const s of ['type = Bug', 'My view', 'Open bugs', GRANT_GH_TOKEN, c.accessToken]) expect(auditText.includes(s), s).toBe(false);
	});
});
