import { env } from 'cloudflare:test';
import { decodeConfig } from '@boardapp/shared/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { desiredStatusOptions } from '../src/handlers/spaces';
import { config, issue, itemsPage, PID, project, REPO, seedSpace, STATUS_OPTS } from './fixtures';
import { pagedItems } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

/** A brand-new GitHub Project: built-in Status (Todo, In Progress, Done), nothing else. */
function newProject() {
	return {
		id: 'PVT_new' + crypto.randomUUID(),
		number: Math.floor(Math.random() * 1e6),
		title: 'Mobile',
		url: 'https://github.com/orgs/acme/projects/3',
		readme: null as string | null,
		viewerCanUpdate: true,
		owner: { __typename: 'Organization', id: 'O_1', login: 'acme' },
		fields: {
			nodes: [
				{
					__typename: 'ProjectV2SingleSelectField',
					id: 'F_status',
					name: 'Status',
					dataType: 'SINGLE_SELECT',
					options: [
						{ id: 'o_todo', name: 'Todo', color: 'GREEN', description: 'This item has not been started' },
						{ id: 'o_prog', name: 'In Progress', color: 'YELLOW', description: '' },
						{ id: 'o_done', name: 'Done', color: 'PURPLE', description: '' }
					]
				},
				{ __typename: 'ProjectV2Field', id: 'F_title', name: 'Title', dataType: 'TITLE' }
			]
		},
		repositories: { nodes: [] as unknown[] }
	};
}

function mockCreate(p = newProject()) {
	let n = 0;
	return mockGitHub()
		.graphql('Owner', { owner: { __typename: 'Organization', id: 'O_1', login: 'acme' }, repos: [REPO] })
		.graphql('CreateProject', { createProjectV2: { projectV2: { id: p.id, number: p.number, url: p.url } } })
		.graphql('ProjectRead', () => ({ node: structuredClone(p) }))
		.graphql('LinkRepo', () => {
			p.repositories.nodes.push(REPO);
			return { linkProjectV2ToRepository: { repository: { id: REPO.id } } };
		})
		.graphql('UpdateField', (call) => {
			const opts = ((call as GqlCall).variables.input as { singleSelectOptions: { id?: string; name: string; color: string; description: string }[] }).singleSelectOptions;
			const field = { ...p.fields.nodes[0]!, options: opts.map((o) => ({ ...o, id: o.id ?? `o_new${n++}` })) };
			p.fields.nodes[0] = field;
			return { updateProjectV2Field: { projectV2Field: field } };
		})
		.graphql('CreateField', (call) => {
			const input = (call as GqlCall).variables.input as { name: string; dataType: string; singleSelectOptions?: { name: string }[]; iterationConfiguration?: unknown };
			const f: Record<string, unknown> = { __typename: 'X', id: `F_${input.name}`, name: input.name, dataType: input.dataType };
			if (input.singleSelectOptions) f.options = input.singleSelectOptions.map((o, i) => ({ ...o, id: `po${i}` }));
			if (input.dataType === 'ITERATION') f.configuration = { duration: 14, startDay: 1, iterations: [], completedIterations: [] };
			p.fields.nodes.push(f as never);
			return { createProjectV2Field: { projectV2Field: f } };
		})
		.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (call) => {
			p.readme = (call as GqlCall).variables.readme as string;
			return { updateProjectV2: { projectV2: { id: p.id } } };
		});
}

const createBody = { name: 'Mobile', key: 'MOB', owner: 'acme', repoIds: [REPO.id], template: 'scrum' };
/** Keys are unique per install (REV-23) and the D1 data is shared within this file. */
let keyN = 0;
const freshKey = () => `K${String(++keyN).padStart(3, '0')}X`;

describe('spaces', () => {
	it('POST /spaces runs the steps in order and writes the config', async () => {
		const { cookie } = await signIn();
		const p = newProject();
		const gh = mockCreate(p);
		const res = await call('/api/spaces', { method: 'POST', cookie, body: json(createBody) });
		expect(res.status).toBe(200);
		const out = (await res.json()) as { space: { key: string }; steps: { step: string; status: string }[]; spaceId: string };
		expect(out.steps.map((s) => `${s.step}:${s.status}`)).toEqual([
			'createProject:done',
			'linkRepos:done',
			'status:done',
			'priority:done',
			'sprint:done',
			'points:done',
			'due:done',
			'config:done',
			'spaceRepos:done'
		]);
		expect(out.space.key).toBe('MOB');
		// REV-23: a second space with the same key (any case) is refused before anything is created.
		const gh3 = mockCreate();
		const dup = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, key: 'MOB' }) });
		expect(dup.status).toBe(409);
		expect(gh3.ops()).not.toContain('CreateProject');
		expect(gh.ops()).toEqual(['Owner', 'CreateProject', 'ProjectRead', 'LinkRepo', 'UpdateField', 'CreateField', 'CreateField', 'CreateField', 'CreateField', 'UpdateReadme']);
		// No second Status field is created.
		expect(gh.gqlCalls('CreateField').map((c) => (c.variables.input as { name: string }).name)).toEqual(['Priority', 'Sprint', 'Story points', 'Due date']);
		const cfg = decodeConfig(p.readme);
		expect(cfg.rev).toBe(1);
		expect(cfg.key).toBe('MOB');
		expect(cfg.fields.status).toBe('F_status');
		expect(cfg.boards[0]!.columns.map((c) => c.name)).toEqual(['To Do', 'In Progress', 'In Review', 'Ready for Testing', 'Done']);
		expect(cfg.statusMeta['o_done']).toEqual({ category: 'done' });
		const rows = await env.DB.prepare('select count(*) as n from space_repos where space_id = ?1').bind(out.spaceId).first<{ n: number }>();
		expect(rows!.n).toBe(1);

		// Retry with the spaceId: nothing is created twice.
		const gh2 = mockCreate(p);
		const res2 = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, spaceId: out.spaceId }) });
		const out2 = (await res2.json()) as { steps: { step: string; status: string }[]; spaceId: string };
		expect(out2.spaceId).toBe(out.spaceId);
		expect(out2.steps.filter((s) => s.status === 'done').map((s) => s.step)).toEqual(['spaceRepos']);
		expect(gh2.ops()).toEqual(['Owner', 'ProjectRead']);
	});

	it('a failed step is reported and a retry resumes from there', async () => {
		const { cookie } = await signIn();
		const p = newProject();
		const gh = mockCreate(p);
		gh.graphql('CreateField', new Response(JSON.stringify({ errors: [{ type: 'FORBIDDEN', message: 'nope' }] }), { status: 200 }));
		const res = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, key: freshKey() }) });
		const out = (await res.json()) as { space: null; steps: { step: string; status: string }[]; spaceId: string };
		expect(out.space).toBeNull();
		expect(out.steps.at(-1)).toMatchObject({ step: 'priority', status: 'failed' });
		const gh2 = mockCreate(p);
		const res2 = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, spaceId: out.spaceId }) });
		const out2 = (await res2.json()) as { space: { id: string }; steps: { step: string; status: string }[] };
		expect(out2.space.id).toBe(out.spaceId);
		expect(out2.steps.map((s) => `${s.step}:${s.status}`).slice(0, 4)).toEqual(['createProject:skipped', 'linkRepos:skipped', 'status:skipped', 'priority:done']);
		expect(gh2.ops()).not.toContain('CreateProject');
	});

	it('updating the built-in Status field keeps existing option ids', () => {
		const { desired, deletes } = desiredStatusOptions([
			{ id: 'o_todo', name: 'Todo', color: 'GREEN', description: 'x' },
			{ id: 'o_prog', name: 'In Progress', color: 'YELLOW', description: '' },
			{ id: 'o_done', name: 'Done', color: 'PURPLE', description: '' }
		]);
		expect(desired.map((d) => d.id ?? null)).toEqual(['o_todo', 'o_prog', null, null, 'o_done']);
		expect(desired.map((d) => d.name)).toEqual(['To Do', 'In Progress', 'In Review', 'Ready for Testing', 'Done']);
		expect(deletes).toEqual([]);
	});

	it('the Status update sent to GitHub carries the old ids', async () => {
		const { cookie } = await signIn();
		const gh = mockCreate();
		await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, key: freshKey() }) });
		const input = gh.gqlCalls('UpdateField')[0]!.variables.input as { fieldId: string; singleSelectOptions: { id?: string; name: string }[] };
		expect(input.fieldId).toBe('F_status');
		expect(input.singleSelectOptions.map((o) => o.id)).toEqual(['o_todo', 'o_prog', undefined, undefined, 'o_done']);
	});

	it('GET /spaces/:sid returns config, statuses with categories, permission', async () => {
		const { cookie, userId } = await signIn('acme-admin');
		const sid = await seedSpace(userId);
		mockGitHub().graphql('Space', { project: project({ iterations: [{ id: 'it1', title: 'Sprint 1', startDate: '2026-12-01', duration: 14 }] }), issues: [] });
		const res = await call(`/api/spaces/${sid}`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { statuses: { id: string; category: string }[]; sprints: { id: string; state: string }[]; viewerPermission: string; key: string };
		expect(d.statuses.map((s) => s.category)).toEqual(['todo', 'inprogress', 'done']);
		expect(d.sprints).toMatchObject([{ id: 'it1', state: 'future' }]);
		expect(d.viewerPermission).toBe('admin');
	});

	it('PATCH config refuses a stale rev with 409 and bumps rev otherwise', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return { updateProjectV2: { projectV2: { id: PID } } };
			});
		const stale = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 2, patch: { name: 'X' } }) });
		expect(stale.status).toBe(409);
		expect(gh.ops()).not.toContain('UpdateReadme');
		const ok = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 3, patch: { name: 'New name' } }) });
		expect(ok.status).toBe(200);
		const cfg = ((await ok.json()) as { config: { rev: number; name: string } }).config;
		expect(cfg).toMatchObject({ rev: 4, name: 'New name' });
		expect(decodeConfig(p.readme).rev).toBe(4);
	});

	it('PATCH config with a new name renames the GitHub Project too (the space list shows Project titles)', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return { updateProjectV2: { projectV2: { id: PID } } };
			})
			.graphql('RenameProject', (c) => {
				p.title = (c as GqlCall).variables.title as string;
				return { updateProjectV2: { projectV2: { id: PID, title: p.title } } };
			});
		const res = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 3, patch: { name: ' Connection detector ' } }) });
		expect(res.status).toBe(200);
		expect(gh.gqlCalls('RenameProject')[0]!.variables).toEqual({ pid: PID, title: 'Connection detector' });
		// Same name as the Project already has, or no name in the patch: no rename.
		await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 4, patch: { name: 'Connection detector' } }) });
		await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 5, patch: { description: 'x' } }) });
		expect(gh.gqlCalls('RenameProject')).toHaveLength(1);
	});

	it('PATCH config still saves when renaming the Project fails', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return { updateProjectV2: { projectV2: { id: PID } } };
			})
			.graphql('RenameProject', new Response(JSON.stringify({ errors: [{ message: 'nope' }] })));
		const res = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 3, patch: { name: 'Renamed' } }) });
		expect(res.status).toBe(200);
		expect(decodeConfig(p.readme).name).toBe('Renamed');
	});

	it('PUT statuses: deleting a status needs moveTo, then moves items before removing it', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('Items', itemsPage([issue(1, { statusId: 'st_prog' }), issue(2, { statusId: 'st_todo' })]))
			.graphql('MoveStatus', { m0: { clientMutationId: null } })
			// Stale read: I_1 read OPEN but is CLOSED; the read-back after the move reopens it.
			.graphql('IssueStates', { nodes: [{ id: 'I_1', state: 'CLOSED' }] })
			.graphql('MoveStatusSettle', {})
			.graphql('UpdateField', (c) => {
				const opts = ((c as GqlCall).variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions;
				return { updateProjectV2Field: { projectV2Field: { id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: opts.map((o, i) => ({ ...o, id: o.id ?? `new${i}` })) } } };
			})
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const options = [
			{ id: 'st_todo', name: 'To Do', color: 'GRAY', category: 'todo' },
			{ id: 'st_done', name: 'Done', color: 'GREEN', category: 'done' },
			{ name: 'Blocked', color: 'RED', category: 'inprogress' }
		];
		const missing = await call(`/api/spaces/${sid}/statuses`, { method: 'PUT', cookie, body: json({ options }) });
		expect(missing.status).toBe(400);
		expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('move_required');
		expect(gh.ops()).not.toContain('UpdateField');

		const res = await call(`/api/spaces/${sid}/statuses`, { method: 'PUT', cookie, body: json({ options, moves: { st_prog: 'st_todo' } }) });
		expect(res.status).toBe(200);
		const ops = gh.ops();
		expect(ops.indexOf('MoveStatus')).toBeLessThan(ops.indexOf('UpdateField'));
		const move = gh.gqlCalls('MoveStatus')[0]!;
		expect(Object.values(move.variables)).toContain('PVTI_1');
		expect(Object.values(move.variables)).not.toContain('PVTI_2');
		expect(Object.values(move.variables)).toContainEqual({ singleSelectOptionId: 'st_todo' });
		expect(ops.indexOf('MoveStatusSettle')).toBeLessThan(ops.indexOf('UpdateField'));
		const settle = gh.gqlCalls('MoveStatusSettle')[0]!;
		expect(settle.query.indexOf('c0: reopenIssue')).toBeLessThan(settle.query.indexOf('s0: updateProjectV2ItemFieldValue'));
		expect(Object.values(settle.variables)).toEqual(['I_1', expect.stringMatching(/^PVT_/), 'PVTI_1', 'F_status', { singleSelectOptionId: 'st_todo' }]);
		const sent = (gh.gqlCalls('UpdateField')[0]!.variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions.map((o) => o.id);
		expect(sent).toEqual(['st_todo', 'st_done', undefined]);
		const cfg = decodeConfig(p.readme);
		expect(cfg.statusMeta['st_prog']).toBeUndefined();
		expect(cfg.boards[0]!.columns.map((c) => c.name)).toEqual(['To Do', 'Done', 'Blocked']);
		const out = (await res.json()) as { statuses: { name: string; category: string }[] };
		expect(out.statuses.find((s) => s.name === 'Blocked')!.category).toBe('inprogress');
	});

	it('REV-02: a status is not deleted until every item page was scanned; the cursor continues the scan', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			// 40 pages (4,000 items); the only item still "In Progress" sits on page 33.
			.graphql('Items', pagedItems(40, (k) => (k === 33 ? [issue(3300, { statusId: 'st_prog' })] : [issue(k + 1, { statusId: 'st_todo' })])))
			.graphql('MoveStatus', { m0: { clientMutationId: null } })
			.graphql('UpdateField', (c) => {
				const opts = ((c as GqlCall).variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions;
				return { updateProjectV2Field: { projectV2Field: { id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: opts.map((o, i) => ({ ...o, id: o.id ?? `new${i}` })) } } };
			})
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const options = [
			{ id: 'st_todo', name: 'To Do', color: 'GRAY', category: 'todo' },
			{ id: 'st_done', name: 'Done', color: 'GREEN', category: 'done' }
		];
		const first = await call(`/api/spaces/${sid}/statuses`, { method: 'PUT', cookie, body: json({ options, moves: { st_prog: 'st_todo' } }) });
		const a = (await first.json()) as { pendingMoves: number; cursor: string | null };
		expect(a.pendingMoves).toBeGreaterThan(0);
		expect(a.cursor).toBeTruthy();
		expect(gh.ops()).not.toContain('UpdateField');
		expect(gh.gqlCalls('Items').length).toBeLessThanOrEqual(30);
		const second = await call(`/api/spaces/${sid}/statuses`, { method: 'PUT', cookie, body: json({ options, moves: { st_prog: 'st_todo' }, cursor: a.cursor }) });
		const b = (await second.json()) as { pendingMoves: number };
		expect(b.pendingMoves).toBe(0);
		expect(Object.values(gh.gqlCalls('MoveStatus')[0]!.variables)).toContain('PVTI_3300');
		expect(gh.ops().indexOf('MoveStatus')).toBeLessThan(gh.ops().indexOf('UpdateField'));
	});

	it('REV-32: moving items off a deleted status into a done status closes them in the same mutation', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('Items', itemsPage([issue(1, { statusId: 'st_prog' }), issue(2, { statusId: 'st_prog', state: 'CLOSED' })]))
			.graphql('MoveStatus', {})
			.graphql('UpdateField', (c) => {
				const opts = ((c as GqlCall).variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions;
				return { updateProjectV2Field: { projectV2Field: { id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: opts } } };
			})
			.graphql('ProjectReadme', () => ({ node: { id: 'PVT_p1', readme: p.readme } }))
			.graphql('UpdateReadme', (c) => {
				p.readme = (c as GqlCall).variables.readme as string;
				return {};
			});
		const options = [
			{ id: 'st_todo', name: 'To Do', color: 'GRAY', category: 'todo' },
			{ id: 'st_done', name: 'Done', color: 'GREEN', category: 'done' }
		];
		const res = await call(`/api/spaces/${sid}/statuses`, { method: 'PUT', cookie, body: json({ options, moves: { st_prog: 'st_done' } }) });
		expect(res.status).toBe(200);
		const q = gh.gqlCalls('MoveStatus')[0]!.query;
		expect(q.match(/closeIssue/g)).toHaveLength(1); // only the open one
		expect(q.indexOf('c0: closeIssue')).toBeLessThan(q.indexOf('m0: updateProjectV2ItemFieldValue'));
	});

	it('REV-16: item values are read 50 at a time so our fields are not cut off', async () => {
		const { DOCS } = await import('../src/gql-docs');
		expect(DOCS.Items).toContain('fieldValues(first: 50)');
		expect(DOCS.Items).not.toContain('fieldValues(first: 20)');
	});

	it('REV-08: PUT /priorities deletes only named options; an option the request does not know is a 409', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const p = project();
		// "Blocker" was added on github.com after the settings page loaded.
		(p.fields.nodes[1] as { options: { id: string; name: string; color: string; description: string }[] }).options.push({ id: 'pr_block', name: 'Blocker', color: 'RED', description: '' });
		const gh = mockGitHub()
			.graphql('Space', () => ({ project: structuredClone(p), issues: [] }))
			.graphql('UpdateField', (c) => {
				const opts = ((c as GqlCall).variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions;
				return { updateProjectV2Field: { projectV2Field: { id: 'F_prio', name: 'Priority', dataType: 'SINGLE_SELECT', options: opts.map((o, i) => ({ ...o, id: o.id ?? `n${i}` })) } } };
			});
		const stale = [
			{ id: 'pr_high', name: 'High', color: 'ORANGE', description: '' },
			{ id: 'pr_low', name: 'Lower', color: 'BLUE', description: '' }
		];
		const res = await call(`/api/spaces/${sid}/priorities`, { method: 'PUT', cookie, body: json({ options: stale }) });
		expect(res.status).toBe(409);
		expect(gh.ops()).not.toContain('UpdateField');
		const ok = await call(`/api/spaces/${sid}/priorities`, { method: 'PUT', cookie, body: json({ options: stale.slice(0, 1), deletes: ['pr_low', 'pr_block'] }) });
		expect(ok.status).toBe(200);
		const sent = (gh.gqlCalls('UpdateField')[0]!.variables.input as { singleSelectOptions: { id?: string }[] }).singleSelectOptions.map((o) => o.id);
		expect(sent).toEqual(['pr_high']);
	});

	it('REV-09: only the creator can resume POST /spaces, and a live space keeps its statuses', async () => {
		const { cookie, userId } = await signIn();
		const other = await signIn('mallory');
		const sid = await seedSpace(userId);
		const gh = mockCreate();
		const res = await call('/api/spaces', { method: 'POST', cookie: other.cookie, body: json({ ...createBody, spaceId: sid }) });
		expect(res.status).toBe(404);
		expect(gh.ops()).toEqual(['Owner']);
		// The creator resuming a finished space: custom statuses stay.
		const p = newProject();
		p.readme = project().readme;
		(p.fields.nodes[0] as { options: unknown[] }).options = [{ id: 'o_rel', name: 'Released', color: 'GREEN', description: '' }];
		const gh2 = mockCreate(p);
		await env.DB.prepare('update spaces set project_node_id = ?1 where id = ?2').bind(p.id + '_' + sid, sid).run();
		const res2 = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, spaceId: sid }) });
		expect(res2.status).toBe(200);
		expect(gh2.ops()).not.toContain('UpdateField');
	});

	it('REV-10: GET work-types never writes to GitHub (a reader gets the label types)', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: { ...project(), viewerCanUpdate: false }, issues: [] })
			.graphql('IssueTypes', { repository: { issueTypes: { nodes: [] } } })
			.on('GET', /^\/repos\/acme\/web\/labels/, [])
			.on('POST', /^\/repos\/acme\/web\/labels/, new Response('{"message":"Must have admin rights"}', { status: 403 }));
		const res = await call(`/api/spaces/${sid}/work-types`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { mode: string; workTypes: { name: string }[] };
		expect(d.mode).toBe('label');
		expect(d.workTypes.map((t) => t.name)).toContain('Bug');
		expect(gh.calls.filter((c) => c.kind === 'rest' && c.method !== 'GET')).toEqual([]);
	});

	it('REV-28: an existing label is left alone; creates count double in the call guard', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.on('POST', '/repos/acme/web/labels', new Response('{"message":"Validation Failed"}', { status: 422 }))
			.on('GET', /^\/repos\/acme\/web\/labels/, [{ name: 'bug', color: 'd73a4a', description: 'team colour' }]);
		const res = await call(`/api/spaces/${sid}/labels`, { method: 'PUT', cookie, body: json({ ops: [{ op: 'create', name: 'bug', color: '00ff00' }] }) });
		expect(res.status).toBe(200);
		expect(gh.calls.filter((c) => c.kind === 'rest' && c.method === 'PATCH')).toEqual([]);
		const ops = Array.from({ length: 21 }, (_, i) => ({ op: 'create', name: `l${i}`, color: '00ff00' }));
		expect((await call(`/api/spaces/${sid}/labels`, { method: 'PUT', cookie, body: json({ ops }) })).status).toBe(400);
	});

	it('REV-31: GET /repos with a search pages through the repo list', async () => {
		const { cookie } = await signIn();
		const repo = (i: number) => ({ node_id: `R${i}`, name: `r${i}`, full_name: `acme/r${i}`, private: false, owner: { login: 'acme' }, permissions: { push: true } });
		const gh = mockGitHub().on(
			'GET',
			/^\/user\/repos/,
			(c) => {
				const page = Number(new URL('https://x' + (c as { path: string }).path).searchParams.get('page'));
				return page === 1 ? Array.from({ length: 100 }, (_, i) => repo(i)) : [repo(150)];
			}
		);
		const d = (await (await call('/api/repos?q=r150', { cookie })).json()) as { repos: { fullName: string }[] };
		expect(d.repos.map((r) => r.fullName)).toEqual(['acme/r150']);
		expect(gh.calls).toHaveLength(2);
	});

	it('REV-30: a config write over the README size guard is a clear 413, not a GitHub error', async () => {
		const { writeConfig } = await import('../src/space');
		const { MAX_README_CHARS } = await import('@boardapp/shared/config');
		const cfg = config();
		cfg.name = 'x'.repeat(70_000);
		const gh = mockGitHub();
		const { GitHub } = await import('../src/github');
		await expect(writeConfig(new GitHub('t'), { id: PID, readme: '' }, cfg)).rejects.toMatchObject({ status: 413, code: 'config_too_large' });
		expect(gh.calls).toEqual([]);
		expect(MAX_README_CHARS).toBeGreaterThan(10_000);
	});

	it('REV-24: POST /spaces refuses more than 10 repos', async () => {
		const { cookie } = await signIn();
		const gh = mockCreate();
		const res = await call('/api/spaces', { method: 'POST', cookie, body: json({ ...createBody, repoIds: Array.from({ length: 11 }, (_, i) => `R_${i}`) }) });
		expect(res.status).toBe(400);
		expect(gh.calls).toEqual([]);
	});

	it('GET /spaces lists only Projects the user can read', async () => {
		const { cookie, userId } = await signIn();
		await seedSpace(userId);
		mockGitHub().graphql('Projects', (c) => ({ nodes: ((c as GqlCall).variables.ids as string[]).map(() => null) }));
		const res = await call('/api/spaces', { cookie });
		expect(((await res.json()) as { spaces: unknown[] }).spaces).toEqual([]);
	});

	it('config fixture is consistent', () => {
		expect(config().statusMeta[STATUS_OPTS[2]!.id]!.category).toBe('done');
	});
});
