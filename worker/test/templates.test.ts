import { decodeConfig } from '@boardapp/shared/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

/** A brand-new GitHub Project (built-in Status only), and the create flow's GitHub replies. */
function newProject() {
	return {
		id: 'PVT_t' + crypto.randomUUID(),
		number: Math.floor(Math.random() * 1e6),
		title: 'Bugs',
		url: 'https://github.com/orgs/acme/projects/9',
		readme: null as string | null,
		viewerCanUpdate: true,
		owner: { __typename: 'Organization', id: 'O_1', login: 'acme' },
		fields: {
			nodes: [
				{ __typename: 'ProjectV2SingleSelectField', id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: [{ id: 'o_todo', name: 'Todo', color: 'GREEN', description: '' }] },
				{ __typename: 'ProjectV2Field', id: 'F_title', name: 'Title', dataType: 'TITLE' }
			] as Record<string, unknown>[]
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
		.graphql('UpdateField', (c) => {
			const opts = ((c as GqlCall).variables.input as { singleSelectOptions: { id?: string; name: string }[] }).singleSelectOptions;
			const field = { ...p.fields.nodes[0]!, options: opts.map((o) => ({ ...o, id: o.id ?? `s_${o.name.replace(/\W/g, '')}${n++}` })) };
			p.fields.nodes[0] = field;
			return { updateProjectV2Field: { projectV2Field: field } };
		})
		.graphql('CreateField', (c) => {
			const input = (c as GqlCall).variables.input as { name: string; dataType: string; singleSelectOptions?: { name: string }[] };
			const f: Record<string, unknown> = { __typename: 'X', id: `F_${input.name}`, name: input.name, dataType: input.dataType };
			if (input.singleSelectOptions) f.options = input.singleSelectOptions.map((o) => ({ ...o, id: `p_${o.name}` }));
			if (input.dataType === 'ITERATION') f.configuration = { duration: 14, startDay: 1, iterations: [], completedIterations: [] };
			p.fields.nodes.push(f);
			return { createProjectV2Field: { projectV2Field: f } };
		})
		.graphql('UpdateReadme', (c) => {
			p.readme = (c as GqlCall).variables.readme as string;
			return { updateProjectV2: { projectV2: { id: p.id } } };
		});
}

let keyN = 0;
const freshKey = () => `TP${String(++keyN).padStart(3, '0')}`;

describe('space templates', () => {
	it('lists the built-in templates; saves a space as a template; deletes only your own', async () => {
		const me = await signIn('tpl-owner');
		const other = await signIn('tpl-other');
		const list = async (cookie: string) => ((await (await call('/api/me/space-templates', { cookie })).json()) as { templates: { id: string; name: string; builtIn: boolean }[] }).templates;
		expect((await list(me.cookie)).map((t) => t.id)).toEqual(['builtin:scrum', 'builtin:kanban', 'builtin:bugs']);

		const sid = await seedSpace(me.userId);
		mockGitHub().graphql('Space', { project: project(), issues: [] });
		const res = await call('/api/me/space-templates', { method: 'POST', cookie: me.cookie, body: json({ sid, name: 'Team setup', description: 'Our usual flow' }) });
		expect(res.status).toBe(200);
		const t = (await res.json()) as { id: string; body: { statuses: { name: string }[]; board: { columns: unknown[] } } };
		expect(t.body.statuses.map((s) => s.name)).toEqual(['To Do', 'In Progress', 'Done']);
		expect((await list(me.cookie)).map((x) => x.name)).toContain('Team setup');
		expect((await list(other.cookie)).map((x) => x.name)).not.toContain('Team setup');
		// The same name twice is a conflict.
		mockGitHub().graphql('Space', { project: project(), issues: [] });
		expect((await call('/api/me/space-templates', { method: 'POST', cookie: me.cookie, body: json({ sid, name: 'Team setup' }) })).status).toBe(409);

		expect((await call(`/api/me/space-templates/${t.id}`, { method: 'DELETE', cookie: other.cookie })).status).toBe(404);
		expect((await call('/api/me/space-templates/builtin:scrum', { method: 'DELETE', cookie: me.cookie })).status).toBe(400);
		expect((await call(`/api/me/space-templates/${t.id}`, { method: 'DELETE', cookie: me.cookie })).status).toBe(204);
	});

	it('creating a space from Bug tracking sets its statuses, priorities, workflow, board and fields, with automation off', async () => {
		const { cookie } = await signIn('tpl-creator');
		const p = newProject();
		const gh = mockCreate(p);
		const res = await call('/api/spaces', { method: 'POST', cookie, body: json({ name: 'Bugs', key: freshKey(), owner: 'acme', repoIds: [REPO.id], template: 'scrum', templateId: 'builtin:bugs' }) });
		const out = (await res.json()) as { space: unknown; steps: { step: string; status: string }[] };
		expect(out.space).not.toBeNull();
		expect(out.steps.find((s) => s.step === 'templateFields')).toEqual({ step: 'templateFields', status: 'done', detail: 'Severity, Environment' });
		const statusInput = gh.gqlCalls('UpdateField')[0]!.variables.input as { singleSelectOptions: { name: string }[] };
		expect(statusInput.singleSelectOptions.map((o) => o.name)).toEqual(['New', 'Triaged', 'Fixing', 'Verifying', 'Fixed', "Won't fix"]);
		const severity = gh.gqlCalls('CreateField').find((c) => (c.variables.input as { name: string }).name === 'Severity')!;
		expect((severity.variables.input as { singleSelectOptions: { name: string }[] }).singleSelectOptions.map((o) => o.name)).toEqual(['Critical', 'Major', 'Minor', 'Cosmetic']);
		const cfg = decodeConfig(p.readme);
		const ids = new Map((p.fields.nodes[0]!.options as { id: string; name: string }[]).map((o) => [o.name, o.id]));
		expect(cfg.boards[0]!.type).toBe('kanban');
		expect(cfg.boards[0]!.columns.map((c) => c.name)).toEqual(['New', 'Triaged', 'Fixing', 'Verifying', 'Closed']);
		expect(cfg.boards[0]!.columns[4]!.statuses).toEqual([ids.get('Fixed'), ids.get("Won't fix")]);
		expect(cfg.workflow.mode).toBe('restricted');
		expect(cfg.workflow.global).toEqual([ids.get("Won't fix")]);
		expect(cfg.statusMeta[ids.get('Fixed')!]).toEqual({ category: 'done' });
		expect(cfg.automation).toEqual({ prOpened: null, prMerged: null });
		expect(cfg.features).toEqual({ sprints: false, estimation: false });
	});

	it('someone else\'s saved template cannot be used', async () => {
		const owner = await signIn('tpl-a');
		const sid = await seedSpace(owner.userId);
		mockGitHub().graphql('Space', { project: project(), issues: [] });
		const t = (await (await call('/api/me/space-templates', { method: 'POST', cookie: owner.cookie, body: json({ sid, name: 'Private one' }) })).json()) as { id: string };
		const thief = await signIn('tpl-b');
		const gh = mockCreate();
		const res = await call('/api/spaces', { method: 'POST', cookie: thief.cookie, body: json({ name: 'X', key: freshKey(), owner: 'acme', repoIds: [REPO.id], template: 'scrum', templateId: t.id }) });
		expect(res.status).toBe(404);
		expect(gh.ops()).not.toContain('CreateProject');
	});
});
