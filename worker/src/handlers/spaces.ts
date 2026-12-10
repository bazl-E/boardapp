import { DOCS } from '../gql-docs';
import { pruneWorkflow } from '@boardapp/shared/workflow';
import { transitionError } from '../workflowGuard';
import { decodeConfig, defaultConfig, hasConfigBlock, assertRev, ConfigError } from '@boardapp/shared/config';
import type { Label, SpaceConfig, StatusCategory } from '@boardapp/shared/domain';
import { applyTemplate, type TemplateBody } from '@boardapp/shared/templates';
import { findTemplate } from './templates';
import { buildSelectOptions, FieldOptionsError, type DesiredOption, type OptionColor, type SelectOption } from '@boardapp/shared/fieldOptions';
import type { Context } from 'hono';
import { hint, itemsHint, mapLimit, today } from '../ctx';
import type { AppEnv, Session } from '../env';
import { conflict, HttpError, invalid, notFound } from '../errors';
import { GitHubError, type GitHub } from '../github';
import { gh } from '../ctx';
import { addClose, addFieldWrite, addReopen, MutationBuilder } from '../gql';
import { settleStates, stateChangeFor, type StatusWrite } from './items';
import { implement } from '../routes';
import { resolveWorkTypes } from '../workTypes';
import {
	fieldById,
	fieldByName,
	getSpaceRow,
	guessCategory,
	iterationField,
	loadSpace,
	permissionOf,
	priorities,
	repoParts,
	selectOptions,
	sprints,
	statuses,
	toRepo,
	toSpace,
	writeConfig,
	type GhField,
	type GhProject,
	type GhRepo,
	type SpaceCtx,
	type SpaceRow
} from '../space';
import { scanMatching } from './items-scan';

export const DEFAULT_STATUSES: { name: string; color: OptionColor; category: StatusCategory }[] = [
	{ name: 'To Do', color: 'GRAY', category: 'todo' },
	{ name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ name: 'In Review', color: 'PURPLE', category: 'inprogress' },
	{ name: 'Ready for Testing', color: 'YELLOW', category: 'inprogress' },
	{ name: 'Done', color: 'GREEN', category: 'done' }
];
export const DEFAULT_PRIORITIES: { name: string; color: OptionColor }[] = [
	{ name: 'Highest', color: 'RED' },
	{ name: 'High', color: 'ORANGE' },
	{ name: 'Medium', color: 'YELLOW' },
	{ name: 'Low', color: 'BLUE' },
	{ name: 'Lowest', color: 'GRAY' }
];

const Q = {
	owner: DOCS.Owner,
	createProject: DOCS.CreateProject,
	project: DOCS.ProjectRead,
	link: DOCS.LinkRepo,
	updateField: DOCS.UpdateField,
	createField: DOCS.CreateField,
	projects: DOCS.Projects
};

type Step = { step: string; status: 'done' | 'skipped' | 'failed' | 'pending'; detail?: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

async function readProject(github: GitHub, pid: string): Promise<GhProject> {
	const d = await github.graphql<{ node: GhProject | null }>(Q.project, { pid });
	if (!d.node?.id) throw notFound('Project not found');
	return d.node;
}

/** Status: update GitHub's built-in field in place, keeping ids where names match. */
export function desiredStatusOptions(current: SelectOption[], wanted: { name: string; color: OptionColor }[] = DEFAULT_STATUSES): { desired: DesiredOption[]; deletes: string[]; unchanged: boolean } {
	const byName = new Map(current.map((o) => [norm(o.name), o]));
	const used = new Set<string>();
	const desired = wanted.map((d) => {
		const cur = byName.get(norm(d.name));
		if (cur && !used.has(cur.id)) {
			used.add(cur.id);
			return { id: cur.id, name: d.name, color: d.color, description: cur.description };
		}
		return { name: d.name, color: d.color, description: '' };
	});
	const deletes = current.filter((o) => !used.has(o.id)).map((o) => o.id);
	const unchanged = deletes.length === 0 && current.length === wanted.length && current.every((o, i) => o.name === wanted[i]!.name);
	return { desired, deletes, unchanged };
}

/** Make sure Status, Priority, Sprint, Story points and Due date exist. Each step checks before it creates. */
async function ensureFields(
	github: GitHub,
	project: GhProject,
	steps: Step[],
	opts: { replaceStatus: boolean; statuses?: { name: string; color: OptionColor }[]; priorities?: { name: string; color: OptionColor }[] }
): Promise<SpaceConfig['fields']> {
	const run = async (step: string, fn: () => Promise<'done' | 'skipped'>) => {
		try {
			steps.push({ step, status: await fn() });
		} catch (e) {
			steps.push({ step, status: 'failed', detail: (e as Error).message });
			throw e;
		}
	};
	const replaceField = (f: GhField) => {
		const i = project.fields.nodes.findIndex((x) => x.id === f.id);
		if (i >= 0) project.fields.nodes[i] = f;
		else project.fields.nodes.push(f);
	};

	await run('status', async () => {
		const f = fieldByName(project, 'Status', 'SINGLE_SELECT');
		if (!f) throw new HttpError(422, 'invalid', 'The Project has no built-in Status field');
		if (!opts.replaceStatus) return 'skipped';
		const cur = selectOptions(f);
		const { desired, deletes, unchanged } = desiredStatusOptions(cur, opts.statuses);
		if (unchanged) return 'skipped';
		const options = buildSelectOptions(cur, desired, deletes);
		const d = await github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(Q.updateField, { input: { fieldId: f.id, singleSelectOptions: options } });
		replaceField(d.updateProjectV2Field.projectV2Field);
		return 'done';
	});
	await run('priority', async () => {
		if (fieldByName(project, 'Priority', 'SINGLE_SELECT')) return 'skipped';
		const d = await github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(Q.createField, {
			input: { projectId: project.id, dataType: 'SINGLE_SELECT', name: 'Priority', singleSelectOptions: (opts.priorities ?? DEFAULT_PRIORITIES).map((p) => ({ name: p.name, color: p.color, description: '' })) }
		});
		replaceField(d.createProjectV2Field.projectV2Field);
		return 'done';
	});
	await run('sprint', async () => {
		if (fieldByName(project, 'Sprint', 'ITERATION')) return 'skipped';
		const create = (iterations: unknown[]) =>
			github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(Q.createField, {
				input: { projectId: project.id, dataType: 'ITERATION', name: 'Sprint', iterationConfiguration: { startDate: today(), duration: 14, iterations } }
			});
		let d;
		try {
			d = await create([]);
		} catch (e) {
			if (!(e instanceof GitHubError) || e.status === 401 || e.status === 429) throw e;
			// GitHub may require at least one iteration.
			d = await create([{ title: 'Sprint 1', startDate: today(), duration: 14 }]);
		}
		replaceField(d.createProjectV2Field.projectV2Field);
		return 'done';
	});
	for (const [step, name, dataType] of [
		['points', 'Story points', 'NUMBER'],
		['due', 'Due date', 'DATE']
	] as const) {
		await run(step, async () => {
			if (fieldByName(project, name, dataType)) return 'skipped';
			const d = await github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(Q.createField, { input: { projectId: project.id, dataType, name } });
			replaceField(d.createProjectV2Field.projectV2Field);
			return 'done';
		});
	}
	return {
		status: fieldByName(project, 'Status', 'SINGLE_SELECT')!.id,
		priority: fieldByName(project, 'Priority', 'SINGLE_SELECT')!.id,
		sprint: fieldByName(project, 'Sprint', 'ITERATION')!.id,
		points: fieldByName(project, 'Story points', 'NUMBER')!.id,
		due: fieldByName(project, 'Due date', 'DATE')!.id
	};
}

/** A fresh config with statusMeta, one column per status, and every iteration as a future sprint. */
function initialConfig(project: GhProject, fields: SpaceConfig['fields'], input: { key: string; name: string; defaultRepo: string; type: 'scrum' | 'kanban' }): SpaceConfig {
	const cfg = defaultConfig(input);
	cfg.fields = fields;
	const opts = selectOptions(fieldById(project, fields.status));
	const cat = new Map(DEFAULT_STATUSES.map((d) => [norm(d.name), d.category]));
	for (const o of opts) cfg.statusMeta[o.id] = { category: cat.get(norm(o.name)) ?? guessCategory(o.name) };
	cfg.boards[0]!.columns = opts.map((o) => ({ name: o.name, statuses: [o.id], min: null, max: null }));
	const it = iterationField(fieldById(project, fields.sprint));
	for (const i of it.iterations) cfg.sprints[i.id] = { state: 'future', goal: null, completedAt: null };
	return cfg;
}

/** Option name (lowercase) to id of a single select field. */
function optionIds(project: GhProject, fieldId: string): Map<string, string> {
	return new Map(selectOptions(fieldById(project, fieldId)).map((o) => [o.name.toLowerCase(), o.id]));
}

/** A template's custom fields, created when the Project has no field of that name yet. */
async function templateFields(github: GitHub, project: GhProject, t: TemplateBody, steps: Step[]): Promise<void> {
	const made: string[] = [];
	try {
		for (const f of t.fields) {
			if (project.fields.nodes.some((x) => x.name.toLowerCase() === f.name.toLowerCase())) continue;
			const input: Record<string, unknown> = { projectId: project.id, dataType: f.dataType, name: f.name };
			if (f.dataType === 'SINGLE_SELECT') input.singleSelectOptions = (f.options?.length ? f.options : ['Option 1']).map((name) => ({ name, color: 'GRAY', description: '' }));
			const d = await github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(Q.createField, { input });
			project.fields.nodes.push(d.createProjectV2Field.projectV2Field);
			made.push(f.name);
		}
		steps.push({ step: 'templateFields', status: made.length ? 'done' : 'skipped', detail: made.join(', ') || undefined });
	} catch (e) {
		steps.push({ step: 'templateFields', status: 'failed', detail: (e as Error).message });
		throw e;
	}
}

/** Space keys are unique across the install, ignoring case (REV-23): links are /s/<KEY>/... */
async function assertKeyFree(c: Context<AppEnv>, key: string, exceptId?: string): Promise<void> {
	const r = await c.env.DB.prepare('select id from spaces where upper(key) = upper(?1) and id != ?2 limit 1').bind(key, exceptId ?? '').first<{ id: string }>();
	if (r) throw conflict(`The key ${key.toUpperCase()} is already used by another space`, { key });
}

async function insertSpaceRepos(c: Context<AppEnv>, sid: string, repos: { id: string; nameWithOwner: string }[]): Promise<void> {
	if (!repos.length) return;
	await c.env.DB.batch(
		repos.map((r) => c.env.DB.prepare('insert or ignore into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, ?3)').bind(sid, r.id, r.nameWithOwner))
	);
}

implement('POST /spaces', async (c, { body, session }) => {
	const github = gh(session);
	const steps: Step[] = [];
	const o = await github.graphql<{ owner: { __typename: 'User' | 'Organization'; id: string; login: string } | null; repos: (GhRepo | null)[] }>(Q.owner, {
		login: body.owner,
		rids: body.repoIds
	});
	if (!o.owner) throw notFound(`No GitHub user or organization named ${body.owner}`);
	const repos = o.repos.filter((r): r is GhRepo => !!r?.id);
	if (repos.length !== body.repoIds.length) throw notFound('Some repositories were not found');
	// A built-in or saved template (PLATFORM round 4) sets statuses, priorities, workflow, board and fields.
	const tpl = body.templateId ? await findTemplate(c.env, session.user.id, body.templateId) : null;
	if (body.templateId && !tpl) throw notFound('Template not found');
	const boardType = tpl?.body.boardType ?? body.template;

	// 1. Project (or resume with spaceId)
	let row: SpaceRow;
	let url: string | undefined;
	if (body.spaceId) {
		// Resume only your own space (REV-09).
		const owner = await c.env.DB.prepare('select created_by from spaces where id = ?1').bind(body.spaceId).first<{ created_by: string | null }>();
		if (!owner || owner.created_by !== session.user.id) throw notFound('Space not found');
		row = (await getSpaceRow(c, body.spaceId)).row;
		steps.push({ step: 'createProject', status: 'skipped' });
	} else {
		await assertKeyFree(c, body.key);
		const d = await github.graphql<{ createProjectV2: { projectV2: { id: string; number: number; url: string } } }>(Q.createProject, { owner: o.owner.id, title: body.name });
		const p = d.createProjectV2.projectV2;
		url = p.url;
		row = {
			id: crypto.randomUUID(),
			project_node_id: p.id,
			owner_login: o.owner.login,
			owner_type: o.owner.__typename,
			project_number: p.number,
			key: body.key,
			sync_mode: 'poll'
		};
		await c.env.DB.prepare('insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key, sync_mode, created_by) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
			.bind(row.id, row.project_node_id, row.owner_login, row.owner_type, row.project_number, row.key, row.sync_mode, session.user.id)
			.run();
		steps.push({ step: 'createProject', status: 'done' });
	}

	try {
		const project = await readProject(github, row.project_node_id);
		url = project.url;
		// 2. link repos
		const linked = new Set(project.repositories.nodes.map((r) => r.id));
		const toLink = repos.filter((r) => !linked.has(r.id));
		for (const r of toLink) await github.graphql(Q.link, { pid: project.id, rid: r.id });
		steps.push({ step: 'linkRepos', status: toLink.length ? 'done' : 'skipped', detail: toLink.map((r) => r.nameWithOwner).join(', ') || undefined });
		// 3-7. fields. Once the config block exists the space is live: its Status options are the
		// team's own and are never replaced with the defaults again (REV-09).
		const fields = await ensureFields(github, project, steps, {
			replaceStatus: !body.spaceId || !hasConfigBlock(project.readme),
			statuses: tpl?.body.statuses,
			priorities: tpl?.body.priorities
		});
		if (tpl?.body.fields.length && !hasConfigBlock(project.readme)) await templateFields(github, project, tpl.body, steps);
		// 8. config block
		if (hasConfigBlock(project.readme)) steps.push({ step: 'config', status: 'skipped' });
		else {
			let cfg = initialConfig(project, fields, { key: body.key, name: body.name, defaultRepo: repos[0]!.id, type: boardType });
			if (tpl) cfg = applyTemplate(cfg, tpl.body, optionIds(project, fields.status), optionIds(project, fields.priority));
			await writeConfig(github, project, cfg);
			steps.push({ step: 'config', status: 'done' });
		}
		// 9. our rows
		await insertSpaceRepos(c, row.id, repos);
		steps.push({ step: 'spaceRepos', status: 'done' });
		return { space: toSpace(row, body.name, url), steps, spaceId: row.id };
	} catch (e) {
		if (e instanceof GitHubError && e.status === 401) throw e;
		if (!steps.length || steps.at(-1)!.status !== 'failed') steps.push({ step: 'error', status: 'failed', detail: (e as Error).message });
		return { space: null, steps, spaceId: row.id };
	}
});

implement('POST /spaces/adopt', async (c, { body, session }) => {
	const github = gh(session);
	const project = await readProject(github, body.projectId);
	if (!project.viewerCanUpdate) throw new HttpError(403, 'forbidden', 'You need admin access to the Project');
	const steps: Step[] = [];
	const existing = await c.env.DB.prepare('select id from spaces where project_node_id = ?1').bind(project.id).first<{ id: string }>();
	await assertKeyFree(c, hasConfigBlock(project.readme) ? decodeConfig(project.readme).key : body.key, existing?.id);
	const fields = await ensureFields(github, project, steps, { replaceStatus: false });
	const repos = project.repositories.nodes;
	let cfg: SpaceConfig;
	if (hasConfigBlock(project.readme)) cfg = decodeConfig(project.readme);
	else cfg = await writeConfig(github, project, initialConfig(project, fields, { key: body.key, name: project.title, defaultRepo: repos[0]?.id ?? '', type: 'kanban' }));
	await c.env.DB.prepare(
		'insert or ignore into spaces (id, project_node_id, owner_login, owner_type, project_number, key, created_by) values (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
	)
		.bind(crypto.randomUUID(), project.id, project.owner.login, project.owner.__typename, project.number, cfg.key, session.user.id)
		.run();
	const row = (await c.env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces where project_node_id = ?1')
		.bind(project.id)
		.first<SpaceRow>())!;
	await insertSpaceRepos(c, row.id, repos);
	return { space: toSpace(row, cfg.name, project.url) };
});

implement('GET /spaces', async (c, { session }) => {
	const rows = await c.env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces order by created_at limit 100').all<SpaceRow>();
	if (!rows.results.length) return { spaces: [] };
	const d = await gh(session).graphql<{ nodes: ({ id: string; title: string; url: string } | null)[] }>(
		Q.projects,
		{ ids: rows.results.map((r) => r.project_node_id) },
		{ allowPartial: true }
	);
	const spaces = [];
	for (let i = 0; i < rows.results.length; i++) {
		const p = d.nodes?.[i];
		if (p?.id) spaces.push(toSpace(rows.results[i]!, p.title, p.url));
	}
	return { spaces };
});

implement('GET /spaces/:sid', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const hooks = new Map(s.repos.map((r) => [r.repo_node_id, r.webhook_id]));
	return {
		...toSpace(s.row, s.config.name, s.project.url),
		config: s.config,
		statuses: statuses(s),
		priorities: priorities(s),
		sprints: sprints(s),
		repos: s.project.repositories.nodes.map((r) => ({ ...toRepo(r), webhookId: hooks.get(r.id) ?? null })),
		viewerPermission: permissionOf(s.project, session)
	};
});

function configConflict(e: unknown): never {
	if (e instanceof ConfigError && e.code === 'rev_conflict') throw conflict(e.message);
	throw e;
}

async function readConfigFresh(s: SpaceCtx): Promise<{ readme: string | null; config: SpaceConfig }> {
	const d = await s.github.graphql<{ node: { id?: string; readme?: string | null } | null }>(DOCS.ProjectReadme, { pid: s.project.id });
	if (!d.node?.id) throw notFound('You cannot open this space on GitHub, or the Project was deleted');
	const readme = d.node.readme ?? null;
	try {
		return { readme, config: decodeConfig(readme) };
	} catch (e) {
		if (e instanceof ConfigError) throw new HttpError(409, 'config_' + e.code, e.message);
		throw e;
	}
}

/**
 * Read-modify-write of the config (REV-07). The README is read again right before the write, so
 * `change` applies to what is on GitHub now (not to the copy loaded at the start of the request),
 * and read back afterwards: when another writer produced the same rev with different content,
 * the change is applied once more on top of theirs; a second clash is a 409.
 */
export async function updateConfig(c: Context<AppEnv>, s: SpaceCtx, change: (cfg: SpaceConfig) => SpaceConfig, expectedRev?: number): Promise<SpaceConfig> {
	let fresh = await readConfigFresh(s);
	if (expectedRev !== undefined) {
		try {
			assertRev(fresh.config, expectedRev);
		} catch (e) {
			configConflict(e);
		}
	}
	let next: SpaceConfig | null = null;
	for (let attempt = 0; attempt < 2; attempt++) {
		s.project.readme = fresh.readme;
		next = await writeConfig(s.github, s.project, change(structuredClone(fresh.config)));
		const back = await readConfigFresh(s);
		const clash = back.config.rev === next.rev && JSON.stringify(back.config) !== JSON.stringify(next);
		if (!clash) break;
		if (attempt === 1) throw conflict('Someone else changed the settings at the same time; reload and try again');
		fresh = back;
	}
	s.config = next!;
	hint(c, s.row.id, { t: 'config', rev: next!.rev, by: s.session.user.login, at: new Date().toISOString() });
	return next!;
}

implement('PATCH /spaces/:sid/config', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	// Pull request rules run as the consenting admin's GitHub account, and field kinds are admin settings (space-fields.ts):
	// only a space admin may change them here (the Automation screen is admin only too).
	const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
	const { actor: _actor, ...autoNow } = s.config.automation;
	const autoPatch = body.patch.automation ? (({ actor: _a, ...rest }) => rest)(body.patch.automation) : undefined;
	const adminOnly = (autoPatch !== undefined && !same(autoPatch, autoNow)) || (body.patch.fieldKinds !== undefined && !same(body.patch.fieldKinds, s.config.fieldKinds));
	if (adminOnly && permissionOf(s.project, session) !== 'admin') throw new HttpError(403, 'forbidden', 'Only space admins can change automation rules and field kinds');
	if (body.patch.key && body.patch.key.toUpperCase() !== s.row.key.toUpperCase()) await assertKeyFree(c, body.patch.key, s.row.id);
	// `automation.actor` (webhook automation consent) only changes through /automation/actor, never here.
	const config = await updateConfig(
		c,
		s,
		(cfg) => ({ ...cfg, ...body.patch, automation: body.patch.automation ? { ...body.patch.automation, actor: cfg.automation.actor ?? null } : cfg.automation }),
		body.rev
	);
	if (body.patch.key && body.patch.key !== s.row.key) await c.env.DB.prepare('update spaces set key = ?1 where id = ?2').bind(body.patch.key, s.row.id).run();
	// Renaming the space renames the GitHub Project too: the space list shows Project titles (one cheap read for all
	// spaces), so without this a renamed space kept its old name there (found in use). Compared with the Project's
	// title, not the old config name, so a save also repairs an earlier mismatch. Best effort: the settings are saved.
	const name = body.patch.name?.trim();
	if (name && name !== s.project.title) await s.github.graphql(DOCS.RenameProject, { pid: s.project.id, title: name }).catch(() => undefined);
	return { config };
});

function optionsError(e: unknown): never {
	if (e instanceof FieldOptionsError) throw new HttpError(400, e.code, e.message);
	throw e;
}

const UPDATE_FIELD = Q.updateField;
const MOVES_PER_REQUEST = 40;
/** Item pages read per status request: 1 load + 30 pages + 4 moves + field + config stays under 50 subrequests. */
const STATUS_SCAN_PAGES = 30;

implement('PUT /spaces/:sid/statuses', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = fieldById(s.project, s.config.fields.status);
	if (!field) throw new HttpError(409, 'config_invalid', 'The Status field in the config is missing on GitHub');
	const cur = selectOptions(field);
	const keep = new Set(body.options.map((o) => o.id).filter(Boolean) as string[]);
	const deletes = cur.filter((o) => !keep.has(o.id)).map((o) => o.id);
	for (const d of deletes) {
		const to = body.moves[d];
		if (!to) throw new HttpError(400, 'move_required', `Status "${cur.find((o) => o.id === d)!.name}" has to name a status to move its items to`, undefined, { optionId: d });
		if (!keep.has(to)) throw invalid(`moveTo ${to} must be a status that is kept`);
		const blocked = transitionError(s, null, d, to);
		if (blocked) throw blocked;
	}
	let options;
	try {
		options = buildSelectOptions(
			cur,
			body.options.map((o) => ({ id: o.id, name: o.name, color: o.color as OptionColor, description: o.description })),
			deletes
		);
	} catch (e) {
		optionsError(e);
	}

	// Move items off deleted statuses first, in chunks. The option is removed only after a scan that
	// reached the last page (REV-02); until then the answer carries pendingMoves and a cursor to resend.
	if (deletes.length) {
		const del = new Set(deletes);
		const fid = s.config.fields.status;
		const scan = await scanMatching(s, (it) => it.values.fieldValues.nodes.some((v) => v.field?.id === fid && v.optionId && del.has(v.optionId)), {
			maxPages: STATUS_SCAN_PAGES,
			max: MOVES_PER_REQUEST,
			cursor: body.cursor
		});
		const now = scan.matches;
		const moved: StatusWrite[] = [];
		for (let i = 0; i < now.length; i += 10) {
			const mb = new MutationBuilder();
			now.slice(i, i + 10).forEach((it, j) => {
				const from = it.values.fieldValues.nodes.find((v) => v.field?.id === fid)!.optionId!;
				const w = { field: 'status' as const, value: body.moves[from]! };
				// The done rule applies to these moves too (REV-32): close into done, reopen out of it.
				const change = stateChangeFor(s, it.issue, w);
				if (change === 'close') addClose(mb, `c${j}`, it.issue.id, 'COMPLETED');
				else if (change === 'reopen') addReopen(mb, `c${j}`, it.issue.id);
				addFieldWrite(mb, `m${j}`, s.config, s.project.id, it.values.id, w);
				moved.push({ issueId: it.issue.id, projectItemId: it.values.id, status: w.value, sent: !!change });
			});
			await s.github.graphql(mb.build('MoveStatus'), mb.vars);
		}
		// Self-healing done rule: one read-back of the moved issues fixes closes or reopens a stale read missed.
		await settleStates(s, moved, 'MoveStatusSettle').catch(() => undefined);
		if (now.length) itemsHint(c, s.row.id, session, now.map((it) => it.issue.id));
		if (!scan.done) return { statuses: statuses(s), pendingMoves: Math.max(1, scan.leftover), cursor: scan.cursor };
	}

	const d = await s.github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(UPDATE_FIELD, { input: { fieldId: field.id, singleSelectOptions: options } });
	const updated = d.updateProjectV2Field.projectV2Field;
	const i = s.project.fields.nodes.findIndex((f) => f.id === field.id);
	s.project.fields.nodes[i] = updated;
	const newOpts = selectOptions(updated);
	const byName = new Map(body.options.map((o) => [o.name.trim().toLowerCase(), o]));
	await updateConfig(c, s, (cfg) => {
		const meta: SpaceConfig['statusMeta'] = {};
		for (const o of newOpts) meta[o.id] = { category: byName.get(o.name.toLowerCase())?.category ?? cfg.statusMeta[o.id]?.category ?? guessCategory(o.name) };
		cfg.statusMeta = meta;
		const valid = new Set(newOpts.map((o) => o.id));
		for (const b of cfg.boards) {
			for (const col of b.columns) col.statuses = col.statuses.filter((x) => valid.has(x));
			b.columns = b.columns.filter((col) => col.statuses.length > 0);
			const mapped = new Set(b.columns.flatMap((col) => col.statuses));
			for (const o of newOpts) if (!mapped.has(o.id) && !cur.some((x) => x.id === o.id)) b.columns.push({ name: o.name, statuses: [o.id], min: null, max: null });
		}
		const pruned = pruneWorkflow(cfg.workflow, valid);
		cfg.workflow.transitions = pruned.transitions;
		cfg.workflow.global = pruned.global;
		if (cfg.workflow.byType) for (const [k, r] of Object.entries(cfg.workflow.byType)) cfg.workflow.byType[k] = pruneWorkflow(r, valid);
		return cfg;
	});
	return { statuses: statuses(s), pendingMoves: 0, cursor: null };
});

implement('PUT /spaces/:sid/priorities', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = fieldById(s.project, s.config.fields.priority);
	if (!field) throw new HttpError(409, 'config_invalid', 'The Priority field in the config is missing on GitHub');
	const cur = selectOptions(field);
	const keep = new Set(body.options.map((o) => o.id).filter(Boolean));
	// Only priorities the request names in `deletes` are removed (REV-08); one it does not mention
	// at all (added on github.com since the page loaded) is a conflict, never a silent delete.
	const named = new Set(body.deletes);
	const unknown = cur.filter((o) => !keep.has(o.id) && !named.has(o.id));
	if (unknown.length)
		throw conflict(`Priorities changed on GitHub since you opened this page (${unknown.map((o) => o.name).join(', ')}); reload and try again`, { priorities: cur });
	const deletes = cur.filter((o) => named.has(o.id) && !keep.has(o.id)).map((o) => o.id);
	let options;
	try {
		options = buildSelectOptions(
			cur,
			body.options.map((o) => ({ id: o.id, name: o.name, color: o.color as OptionColor, description: o.description })),
			deletes
		);
	} catch (e) {
		optionsError(e);
	}
	const d = await s.github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(UPDATE_FIELD, { input: { fieldId: field.id, singleSelectOptions: options } });
	hint(c, s.row.id, { t: 'config', rev: s.config.rev, by: session.user.login, at: new Date().toISOString() });
	return { priorities: selectOptions(d.updateProjectV2Field.projectV2Field) };
});

/* ---------- labels, work types, members, repos ---------- */

interface RestLabel {
	name: string;
	color: string;
	description: string | null;
}

async function repoLabels(github: GitHub, fullName: string): Promise<RestLabel[]> {
	return github.rest<RestLabel[]>('GET', `/repos/${fullName}/labels?per_page=100`);
}

implement('GET /spaces/:sid/labels', async (c, { params }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(c.get('session')!);
	const lists = await mapLimit(repos, 4, (r) => repoLabels(github, r.repo_full_name).catch(() => [] as RestLabel[]));
	const seen = new Map<string, Label>();
	for (const l of lists.flat()) if (!seen.has(l.name.toLowerCase())) seen.set(l.name.toLowerCase(), { name: l.name, color: l.color, description: l.description });
	return { labels: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)) };
});

const enc = encodeURIComponent;

/** Label colours the server picks from (hex without '#'), readable with dark or light text. */
export const LABEL_PALETTE = ['0e8a16', '1d76db', 'b60205', 'd93f0b', 'fbca04', '5319e7', '006b75', 'e99695', 'c5def5', 'bfd4f2', 'd4c5f9', 'f9d0c4', 'fef2c0', 'c2e0c6', '0052cc', 'bfdadc'];

/** A palette colour not in `used`, starting from one derived from the name (stable for the same name). */
export function pickLabelColor(name: string, used: Set<string>): string {
	let h = 0;
	for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	for (let k = 0; k < LABEL_PALETTE.length; k++) {
		const c = LABEL_PALETTE[(h + k) % LABEL_PALETTE.length]!;
		if (!used.has(c)) return c;
	}
	return LABEL_PALETTE[h % LABEL_PALETTE.length]!;
}

implement('PUT /spaces/:sid/labels', async (c, { params, body, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	// A create can cost two calls (the create, then a 404/422 check); count it twice (REV-28).
	const cost = body.ops.reduce((n, op) => n + (op.op === 'create' ? 2 : 1), 0);
	if (repos.length * cost > 40) throw invalid('Too many label changes at once; send fewer operations');
	const github = gh(session);
	// Labels created without a colour get one the space does not use yet.
	if (body.ops.some((op) => op.op === 'create' && !op.color)) {
		const used = new Set((repos.length ? await repoLabels(github, repos[0]!.repo_full_name).catch(() => [] as RestLabel[]) : []).map((l) => l.color.toLowerCase()));
		for (const op of body.ops) if (op.op === 'create' && !op.color) used.add((op.color = pickLabelColor(op.name, used)));
	}
	for (const r of repos) {
		for (const op of body.ops) {
			const base = `/repos/${r.repo_full_name}/labels`;
			try {
				if (op.op === 'create') {
					try {
						await github.rest('POST', base, { name: op.name, color: (op.color ?? 'ededed').replace(/^#/, ''), description: op.description });
					} catch (e) {
						// 422: the repo already has the label. Leave the team's colour and description alone (REV-28).
						if (!(e instanceof GitHubError && e.status === 422)) throw e;
					}
				} else if (op.op === 'rename') {
					await github.rest('PATCH', `${base}/${enc(op.name)}`, { new_name: op.newName, ...(op.color ? { color: op.color.replace(/^#/, '') } : {}) });
				} else {
					await github.rest('DELETE', `${base}/${enc(op.name)}`);
				}
			} catch (e) {
				if (e instanceof GitHubError && e.status === 404 && op.op !== 'create') continue; // not in this repo
				throw e;
			}
		}
	}
	const labels = repos.length ? await repoLabels(github, repos[0]!.repo_full_name) : [];
	return { labels: labels.map((l) => ({ name: l.name, color: l.color, description: l.description })) };
});

// Hybrid work types (native issue types where the owner has them, `type:` labels otherwise): see workTypes.ts.
implement('GET /spaces/:sid/work-types', async (c, { params, session }) => resolveWorkTypes(await loadSpace(c, session, params.sid)));

implement('GET /spaces/:sid/members', async (c, { params, query, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	const lists = await mapLimit(repos.slice(0, 10), 4, async (r) => {
		const { owner, name } = repoParts(r.repo_full_name);
		type U = { id: string; login: string; name: string | null; avatarUrl: string };
		const d = await github.graphql<{ repository: { assignableUsers: { nodes: U[] }; mentionableUsers?: { nodes: U[] } } | null }>(
			DOCS.Members,
			{ owner, name, q: query.q ?? null }
		);
		return {
			assignable: d.repository?.assignableUsers.nodes ?? [],
			mentionable: d.repository?.mentionableUsers?.nodes ?? []
		};
	});
	// Assignable in any linked repo wins; people who can only be @mentioned get `assignable: false`.
	const seen = new Map<string, { nodeId: string; login: string; name: string | null; avatarUrl: string; assignable: boolean }>();
	for (const l of lists) for (const u of l.assignable) seen.set(u.login, { nodeId: u.id, login: u.login, name: u.name, avatarUrl: u.avatarUrl, assignable: true });
	for (const l of lists) for (const u of l.mentionable) if (!seen.has(u.login)) seen.set(u.login, { nodeId: u.id, login: u.login, name: u.name, avatarUrl: u.avatarUrl, assignable: false });
	return { users: [...seen.values()].sort((a, b) => a.login.localeCompare(b.login)) };
});

interface RestRepo {
	node_id: string;
	name: string;
	full_name: string;
	private: boolean;
	owner: { login: string };
	permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean };
}

/** Pages of /user/repos read when the user filters (REV-31); one page otherwise. */
const REPO_PAGES_WHEN_FILTERING = 5;

implement('GET /repos', async (_c, { query, session }) => {
	const github = gh(session);
	const pages = query.q || query.owner ? REPO_PAGES_WHEN_FILTERING : 1;
	const list: RestRepo[] = [];
	for (let page = 1; page <= pages; page++) {
		const batch = await github.rest<RestRepo[]>('GET', `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
		list.push(...batch);
		if (batch.length < 100) break;
	}
	const q = query.q?.toLowerCase();
	const repos = list
		.filter((r) => r.permissions?.push || r.permissions?.admin || r.permissions?.maintain)
		.filter((r) => !q || r.full_name.toLowerCase().includes(q))
		.filter((r) => !query.owner || r.owner.login.toLowerCase() === query.owner.toLowerCase())
		.map((r) => ({
			id: r.node_id,
			owner: r.owner.login,
			name: r.name,
			fullName: r.full_name,
			private: r.private,
			viewerPermission: r.permissions?.admin ? ('ADMIN' as const) : r.permissions?.maintain ? ('MAINTAIN' as const) : ('WRITE' as const)
		}));
	return { repos };
});

export type { Session };
