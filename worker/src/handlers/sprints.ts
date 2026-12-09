import { DOCS } from '../gql-docs';
import type { Sprint } from '@boardapp/shared/domain';
import { addIteration, deleteIteration, durationBetween, FieldOptionsError, iterationEnd, updateIteration, type IterationConfigInput } from '@boardapp/shared/fieldOptions';
import type { Context } from 'hono';
import { hint } from '../ctx';
import type { AppEnv } from '../env';
import { conflict, HttpError, invalid, notFound } from '../errors';
import { implement } from '../routes';
import { categoryOf, fieldById, iterationField, loadSpace, sprints, type GhField, type SpaceCtx } from '../space';
import { scanItems, scanMatching } from './items-scan';

/** Item pages read per completion request (1 load + 1 iteration write + 35 pages + config writes < 50). */
const COMPLETE_SCAN_PAGES = 35;
import { notifySprint } from '../notify-hooks';

/** Logins assigned to any item in a sprint (from scanned items). */
function sprintPeople(s: SpaceCtx, scanned: Awaited<ReturnType<typeof scanItems>>, spid: string): string[] {
	const fid = s.config.fields.sprint;
	const out = new Set<string>();
	for (const it of scanned)
		if (it.values.fieldValues.nodes.some((v) => v.field?.id === fid && v.iterationId === spid)) for (const a of it.issue.assignees.nodes) out.add(a.login);
	return [...out];
}
import { updateConfig } from './spaces';

const UPDATE_ITERATIONS = DOCS.UpdateIterations;

function sprintField(s: SpaceCtx): GhField {
	const f = fieldById(s.project, s.config.fields.sprint);
	if (!f) throw new HttpError(409, 'config_invalid', 'The Sprint field in the config is missing on GitHub');
	return f;
}

function build<T>(fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (e instanceof FieldOptionsError) throw new HttpError(400, e.code, e.message);
		throw e;
	}
}

/** Write the whole iteration list (built by shared/fieldOptions, so no id is dropped) and refresh the cached field. */
async function writeIterations(s: SpaceCtx, field: GhField, input: IterationConfigInput): Promise<void> {
	const d = await s.github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(UPDATE_ITERATIONS, {
		input: { fieldId: field.id, iterationConfiguration: input }
	});
	const i = s.project.fields.nodes.findIndex((f) => f.id === field.id);
	s.project.fields.nodes[i] = d.updateProjectV2Field.projectV2Field;
}

function sprintOf(s: SpaceCtx, id: string): Sprint {
	const sp = sprints(s).find((x) => x.id === id);
	if (!sp) throw notFound('Sprint not found');
	return sp;
}

function sprintsHint(c: Context<AppEnv>, s: SpaceCtx, id?: string): void {
	hint(c, s.row.id, { t: 'sprints', id, by: s.session.user.login, at: new Date().toISOString() });
}

implement('POST /spaces/:sid/sprints', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const before = iterationField(field);
	const known = new Set([...before.iterations, ...before.completedIterations].map((i) => i.id));
	await writeIterations(s, field, build(() => addIteration(before, { title: body.name, startDate: body.start, duration: body.duration })));
	const after = iterationField(fieldById(s.project, field.id));
	const created = [...after.iterations, ...after.completedIterations].find((i) => !known.has(i.id));
	if (!created) throw new HttpError(502, 'github_error', 'GitHub did not return the new sprint');
	await updateConfig(c, s, (cfg) => {
		cfg.sprints[created.id] = { state: 'future', goal: null, completedAt: null };
		return cfg;
	});
	sprintsHint(c, s, created.id);
	return sprintOf(s, created.id);
});

implement('PATCH /spaces/:sid/sprints/:spid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const cur = sprintOf(s, params.spid);
	const start = body.start ?? cur.startDate;
	const end = body.end ?? iterationEnd(cur.startDate, cur.duration);
	const duration = durationBetween(start, end);
	if (duration < 1) throw invalid('The end date must be on or after the start date');
	if (body.name !== undefined || body.start !== undefined || body.end !== undefined)
		await writeIterations(s, field, build(() => updateIteration(iterationField(field), params.spid, { title: body.name ?? cur.title, startDate: start, duration })));
	if (body.goal !== undefined)
		await updateConfig(c, s, (cfg) => {
			const m = cfg.sprints[params.spid] ?? { state: cur.state, goal: null, completedAt: null };
			cfg.sprints[params.spid] = { ...m, goal: body.goal ?? null };
			return cfg;
		});
	sprintsHint(c, s, params.spid);
	return sprintOf(s, params.spid);
});

implement('DELETE /spaces/:sid/sprints/:spid', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const cur = sprintOf(s, params.spid);
	if (cur.state !== 'future') throw conflict('Only future sprints can be deleted');
	// Deleting the iteration clears it on its items: they return to the backlog.
	await writeIterations(s, field, build(() => deleteIteration(iterationField(field), params.spid)));
	if (s.config.sprints[params.spid])
		await updateConfig(c, s, (cfg) => {
			delete cfg.sprints[params.spid];
			return cfg;
		});
	sprintsHint(c, s, params.spid);
	return null;
});

implement('POST /spaces/:sid/sprints/:spid/start', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const cur = sprintOf(s, params.spid);
	if (cur.state !== 'future') throw conflict(`This sprint is ${cur.state}`);
	const active = sprints(s).find((x) => x.state === 'active' && x.id !== params.spid);
	if (active) throw conflict(`Sprint "${active.title}" is still active; complete it first`, { activeSprintId: active.id });
	const duration = durationBetween(body.start, body.end);
	if (duration < 1) throw invalid('The end date must be on or after the start date');
	if (cur.title !== body.name || cur.startDate !== body.start || cur.duration !== duration)
		await writeIterations(s, field, build(() => updateIteration(iterationField(field), params.spid, { title: body.name, startDate: body.start, duration })));
	await updateConfig(c, s, (cfg) => {
		cfg.sprints[params.spid] = { state: 'active', goal: body.goal ?? null, completedAt: null };
		return cfg;
	});
	sprintsHint(c, s, params.spid);
	notifySprint(c, s, session.user.login, params.spid, body.name, 'sprint_started', async () => sprintPeople(s, await scanItems(s, 10), params.spid));
	return sprintOf(s, params.spid);
});

implement('POST /spaces/:sid/sprints/:spid/complete', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const cur = sprintOf(s, params.spid);
	if (cur.state !== 'active') throw conflict(`Only the active sprint can be completed (this one is ${cur.state})`);

	let target: string | null = null;
	if (body.destination === 'new') {
		const start = iterationEnd(cur.startDate, cur.duration);
		const d = new Date(start + 'T00:00:00Z');
		d.setUTCDate(d.getUTCDate() + 1);
		const before = iterationField(field);
		const known = new Set([...before.iterations, ...before.completedIterations].map((i) => i.id));
		const n = sprints(s).length + 1;
		await writeIterations(s, field, build(() => addIteration(before, { title: `Sprint ${n}`, startDate: d.toISOString().slice(0, 10), duration: cur.duration })));
		const after = iterationField(fieldById(s.project, field.id));
		target = [...after.iterations, ...after.completedIterations].find((i) => !known.has(i.id))?.id ?? null;
		if (!target) throw new HttpError(502, 'github_error', 'GitHub did not return the new sprint');
	} else if (body.destination !== 'backlog') {
		const dest = sprints(s).find((x) => x.id === body.destination);
		if (!dest || dest.state !== 'future') throw invalid('The destination must be a future sprint, "new" or "backlog"');
		target = dest.id;
	}

	// Open work = in this sprint, issue open, status not in a done category. The scan pages through
	// every item (REV-02): when it cannot finish in this request the sprint stays active and the
	// answer carries a cursor; the app moves this chunk and calls again with it.
	const fid = s.config.fields.sprint;
	const sfid = s.config.fields.status;
	const scan = await scanMatching(
		s,
		(it) => {
			const vals = it.values.fieldValues.nodes;
			if (!vals.some((v) => v.field?.id === fid && v.iterationId === params.spid)) return false;
			if (it.issue.state !== 'OPEN') return false;
			const st = vals.find((v) => v.field?.id === sfid)?.optionId ?? null;
			return categoryOf(s, st) !== 'done';
		},
		{ maxPages: COMPLETE_SCAN_PAGES, max: Number.MAX_SAFE_INTEGER, cursor: body.cursor }
	);
	const openItemIds = scan.matches.map((it) => it.issue.id);
	if (!scan.done) return { openItemIds, target, sprint: sprintOf(s, params.spid), cursor: scan.cursor };
	const scanned = scan.scanned;

	await updateConfig(c, s, (cfg) => {
		cfg.sprints[params.spid] = { state: 'closed', goal: cfg.sprints[params.spid]?.goal ?? null, completedAt: new Date().toISOString() };
		if (target && !cfg.sprints[target]) cfg.sprints[target] = { state: 'future', goal: null, completedAt: null };
		return cfg;
	});
	sprintsHint(c, s, params.spid);
	notifySprint(c, s, session.user.login, params.spid, cur.title, 'sprint_completed', () => sprintPeople(s, scanned, params.spid));
	return { openItemIds, target, sprint: sprintOf(s, params.spid), cursor: null };
});
