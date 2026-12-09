import { env } from 'cloudflare:test';
import { buildSchema, parse, validate } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addFieldWrite, MutationBuilder } from '../src/gql';
import { addItemById, MAX_IMPORT } from '../src/import';
import schemaSdl from './fixtures/github-schema.graphql?raw';
import { config, issue, itemsPage, PID, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn, type Call, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const ISSUES_RE = /^\/repos\/acme\/web\/issues\?/;

function rest(n: number, state: 'open' | 'closed' = 'open', pr = false) {
	return { node_id: `I_${n}`, number: n, state, updated_at: '2026-12-09T00:00:00Z', ...(pr ? { pull_request: { url: 'x' } } : {}) };
}
/** An issue that is not in the Project yet. */
function outside(n: number, state: 'OPEN' | 'CLOSED' = 'OPEN') {
	return { ...issue(n, { state }), projectItems: { nodes: [] } };
}
/** `IssuesByIds` reply built from the requested ids. */
function byIds(lookup: (id: string) => unknown) {
	return (c: Call) => ({ nodes: ((c as GqlCall).variables.iids as string[]).map(lookup) });
}
/** Aliased add reply: one item per alias. */
function addReply(c: Call) {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries((c as GqlCall).variables)) if (typeof v === 'string' && v.startsWith('I_')) out[`a${Object.keys(out).length}`] = { item: { id: 'PVTI_new_' + v } };
	return out;
}
function statusReply(c: Call) {
	const n = (c as GqlCall).query.match(/\bs\d+:/g)?.length ?? 0;
	return Object.fromEntries(Array.from({ length: n }, (_, k) => [`s${k}`, { clientMutationId: null }]));
}

async function setup() {
	const { cookie, userId } = await signIn();
	const sid = await seedSpace(userId);
	return { cookie, sid };
}
async function lastImport(sid: string): Promise<string | null> {
	const r = await env.DB.prepare('select last_import_at from repo_sync where space_id = ?1').bind(sid).first<{ last_import_at: string | null }>();
	return r?.last_import_at ?? null;
}
type ListBody = { items: { id: string; key: string; statusId: string | null; position: number }[]; cursor: string | null };

describe('repo issue import', () => {
	it('first import adds open and recently closed issues, skips PRs and issues already in the Project', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1, { statusId: 'st_prog' })]))
			.on('GET', ISSUES_RE, (c: Call) => {
				const p = (c as { path: string }).path;
				return p.includes('state=open') ? [rest(1), rest(2), rest(3, 'open', true), rest(5)] : [rest(4, 'closed'), rest(2)];
			})
			// I_5 already has an (archived) item in this Project: not added again.
			.graphql('IssuesByIds', byIds((id) => (id === 'I_5' ? issue(5) : outside(Number(id.slice(2)), id === 'I_4' ? 'CLOSED' : 'OPEN'))))
			.graphql('ImportAdd', addReply)
			.graphql('ImportStatus', statusReply);
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as ListBody;
		expect(d.items.map((i) => [i.key, i.statusId, i.position])).toEqual([
			['APP-1', 'st_prog', 0],
			['APP-2', 'st_todo', 1],
			['APP-4', 'st_done', 2]
		]);
		const listings = gh.calls.filter((c) => c.kind === 'rest').map((c) => (c as { path: string }).path);
		expect(listings).toHaveLength(2);
		expect(listings[0]).toMatch(/state=open&per_page=100&sort=updated/);
		expect(listings[1]).toMatch(/state=all&since=2026-1/);
		expect(gh.gqlCalls('IssuesByIds')[0]!.variables.iids).toEqual(['I_2', 'I_5', 'I_4']);
		const add = gh.gqlCalls('ImportAdd')[0]!;
		expect(Object.values(add.variables)).toEqual([PID, 'I_2', PID, 'I_4']);
		const st = gh.gqlCalls('ImportStatus')[0]!;
		expect(Object.values(st.variables)).toEqual([
			PID, 'PVTI_new_I_2', 'F_status', { singleSelectOptionId: 'st_todo' },
			PID, 'PVTI_new_I_4', 'F_status', { singleSelectOptionId: 'st_done' }
		]);
		expect(await lastImport(sid)).not.toBeNull();
	});

	it('open issues get the status of the first board column when it is not the first to-do', async () => {
		const { cookie, sid } = await setup();
		const cfg = config();
		cfg.boards[0]!.columns = [{ name: 'Doing', statuses: ['st_prog'], min: null, max: null }, ...cfg.boards[0]!.columns];
		const gh = mockGitHub()
			.graphql('Space', { project: project({ config: cfg }), issues: [] })
			.graphql('Items', itemsPage([]))
			.on('GET', ISSUES_RE, (c: Call) => ((c as { path: string }).path.includes('state=open') ? [rest(7)] : []))
			.graphql('IssuesByIds', byIds((id) => outside(Number(id.slice(2)))))
			.graphql('ImportAdd', addReply)
			.graphql('ImportStatus', statusReply);
		const d = (await (await call(`/api/spaces/${sid}/items`, { cookie })).json()) as ListBody;
		expect(d.items.map((i) => i.statusId)).toEqual(['st_prog']);
		expect(gh.ops()).toContain('ImportStatus');
	});

	it('later imports only ask for issues updated since the last import, minus 2 minutes', async () => {
		const { cookie, sid } = await setup();
		const before = new Date(Date.now() - 10 * 60_000).toISOString();
		await env.DB.prepare('insert into repo_sync (space_id, repo_node_id, last_import_at) values (?1, ?2, ?3)').bind(sid, 'R_1', before).run();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1)]))
			.on('GET', ISSUES_RE, [rest(1)]);
		const d = (await (await call(`/api/spaces/${sid}/items`, { cookie })).json()) as ListBody;
		expect(d.items).toHaveLength(1);
		const paths = gh.calls.filter((c) => c.kind === 'rest').map((c) => (c as { path: string }).path);
		expect(paths).toHaveLength(1);
		const since = new URL('https://x' + paths[0]).searchParams.get('since')!;
		expect(Date.parse(before) - Date.parse(since)).toBe(2 * 60_000);
		expect(new URL('https://x' + paths[0]).searchParams.get('state')).toBe('all');
		// Nothing new: no check, no writes; the time still moves on.
		expect(gh.ops()).toEqual(['Space', 'Items', 'GET /repos/acme/web/issues']);
		expect(Date.parse((await lastImport(sid))!)).toBeGreaterThan(Date.parse(before));
	});

	it('read-only users only list', async () => {
		const { cookie, sid } = await setup();
		const gh = mockGitHub()
			.graphql('Space', { project: { ...project(), viewerCanUpdate: false }, issues: [] })
			.graphql('Items', itemsPage([issue(1)]));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		expect(gh.ops()).toEqual(['Space', 'Items']);
		expect(await lastImport(sid)).toBeNull();
	});

	it('skips the import when the last one is under 30 seconds old', async () => {
		const { cookie, sid } = await setup();
		await env.DB.prepare('insert into repo_sync (space_id, repo_node_id, last_import_at) values (?1, ?2, ?3)')
			.bind(sid, 'R_1', new Date(Date.now() - 10_000).toISOString())
			.run();
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1)]));
		await call(`/api/spaces/${sid}/items`, { cookie });
		expect(gh.ops()).toEqual(['Space', 'Items']);
	});

	it('imports at most MAX_IMPORT issues per call and continues on the next call', async () => {
		const { cookie, sid } = await setup();
		const all = Array.from({ length: MAX_IMPORT + 5 }, (_, k) => rest(k + 10));
		let gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([]))
			.on('GET', ISSUES_RE, (c: Call) => ((c as { path: string }).path.includes('state=open') ? all : []))
			.graphql('IssuesByIds', byIds((id) => outside(Number(id.slice(2)))))
			.graphql('ImportAdd', addReply)
			.graphql('ImportStatus', statusReply);
		let d = (await (await call(`/api/spaces/${sid}/items`, { cookie })).json()) as ListBody;
		expect(d.items).toHaveLength(MAX_IMPORT);
		expect(gh.gqlCalls('ImportAdd')).toHaveLength(2);
		expect(await lastImport(sid)).toBeNull(); // not finished: the next call lists again

		vi.unstubAllGlobals();
		const inProject = all.slice(0, MAX_IMPORT).map((r) => issue(Number(r.node_id.slice(2))));
		gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage(inProject))
			.on('GET', ISSUES_RE, (c: Call) => ((c as { path: string }).path.includes('state=open') ? all : []))
			.graphql('IssuesByIds', byIds((id) => outside(Number(id.slice(2)))))
			.graphql('ImportAdd', addReply)
			.graphql('ImportStatus', statusReply);
		d = (await (await call(`/api/spaces/${sid}/items`, { cookie })).json()) as ListBody;
		expect(d.items).toHaveLength(MAX_IMPORT + 5);
		expect(gh.gqlCalls('IssuesByIds')[0]!.variables.iids).toHaveLength(5);
		expect(await lastImport(sid)).not.toBeNull();
	});

	it('a failed add leaves last_import_at alone and still returns the listing', async () => {
		const { cookie, sid } = await setup();
		mockGitHub()
			.graphql('Space', { project: project(), issues: [] })
			.graphql('Items', itemsPage([issue(1)]))
			.on('GET', ISSUES_RE, [rest(2)])
			.graphql('IssuesByIds', byIds((id) => outside(Number(id.slice(2)))))
			.graphql('ImportAdd', new Response(JSON.stringify({ errors: [{ type: 'FORBIDDEN', message: 'no' }] })));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		expect(((await res.json()) as ListBody).items.map((i) => i.key)).toEqual(['APP-1']);
		expect(await lastImport(sid)).toBeNull();
	});

	it('the import mutations validate against the GitHub schema', () => {
		const schema = buildSchema(schemaSdl, { assumeValidSDL: true, assumeValid: true });
		const add = new MutationBuilder();
		addItemById(add, 'a0', 'P', 'I');
		addItemById(add, 'a1', 'P', 'I2');
		const set = new MutationBuilder();
		addFieldWrite(set, 's0', config(), 'P', 'PVTI', { field: 'status', value: 'opt' });
		for (const doc of [add.build('ImportAdd'), set.build('ImportStatus')]) expect(validate(schema, parse(doc)).map((e) => e.message)).toEqual([]);
	});
});
