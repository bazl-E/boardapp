/**
 * Automation rules routes (PLATFORM round 4). Anyone in the space can read the rules; only space admins can
 * change them. The dry run reads the space's items with the caller's own session and changes nothing.
 */
import { dryRun, MAX_RULES } from '@boardapp/shared/automationRules';
import type { Item } from '@boardapp/shared/domain';
import { detailOf, loadRules } from '../automation-rules';
import { forbidden, HttpError, invalid } from '../errors';
import { callRoute } from '../mcp/server';
import { implement } from '../routes';
import { loadSpace, permissionOf } from '../space';

implement('GET /spaces/:sid/automation-rules', async (c, { params, session }) => {
	await loadSpace(c, session, params.sid);
	const r = await c.env.DB.prepare('select updated_by, updated_at from automation_rules where space_id = ?1').bind(params.sid).first<{ updated_by: string | null; updated_at: string | null }>();
	return { rules: await loadRules(c.env, params.sid), updatedBy: r?.updated_by ?? null, updatedAt: r?.updated_at ?? null };
});

implement('PUT /spaces/:sid/automation-rules', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	if (permissionOf(s.project, session) !== 'admin') throw forbidden('Only space admins can change automation rules');
	if (body.rules.length > MAX_RULES) throw invalid(`A space can have ${MAX_RULES} rules at most`);
	const ids = new Set<string>();
	for (const r of body.rules) {
		if (ids.has(r.id)) throw invalid(`Two rules share the id ${r.id}`);
		ids.add(r.id);
	}
	const now = new Date().toISOString();
	await c.env.DB.prepare(
		`insert into automation_rules (space_id, rules, updated_by, updated_at) values (?1, ?2, ?3, ?4)
		 on conflict (space_id) do update set rules = excluded.rules, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
	)
		.bind(params.sid, JSON.stringify(body.rules), session.user.login, now)
		.run();
	return { rules: body.rules, updatedBy: session.user.login, updatedAt: now };
});

implement('POST /spaces/:sid/automation-rules/dry-run', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	// The same item list the board shows, read as the caller (first page); nothing is written.
	const res = await callRoute(c.env, c.executionCtx as unknown as Parameters<typeof callRoute>[1], session, 'GET /spaces/:sid/items', { sid: params.sid }, {}, undefined);
	if (!res.ok) throw new HttpError(res.status === 429 ? 429 : 502, 'github_error', 'Could not read the work items for the dry run');
	const list = (await res.json()) as { items: Item[] };
	const space = detailOf(s);
	return dryRun(body.rule, list.items.slice(0, 200), space, { space, me: session.user.login }, session.user.login);
});
