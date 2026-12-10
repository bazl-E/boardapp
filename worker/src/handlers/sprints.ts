import { DOCS } from '../gql-docs';
import type { Sprint } from '@boardapp/shared/domain';
import {
	addDays,
	addIteration,
	deleteIteration,
	durationBetween,
	FieldOptionsError,
	iterationEnd,
	iterationIds,
	nextFreeStart,
	planSprintStart,
	truncateIteration,
	updateIteration,
	type IterationConfigInput
} from '@boardapp/shared/fieldOptions';
import type { SpaceConfig } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { hint } from '../ctx';
import type { AppEnv } from '../env';
import { conflict, HttpError, invalid, notFound } from '../errors';
import { GitHubError } from '../github';
import { implement } from '../routes';
import { categoryOf, fieldById, iterationField, loadSpace, sprints, type GhField, type GhProject, type SpaceCtx } from '../space';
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

/** Points and item count in a sprint (open and done items alike), from scanned items. */
export function sprintCommitment(s: SpaceCtx, scanned: Awaited<ReturnType<typeof scanItems>>, spid: string): { points: number; count: number } {
	const fid = s.config.fields.sprint;
	const pid = s.config.fields.points;
	let points = 0;
	let count = 0;
	for (const it of scanned) {
		const vals = it.values.fieldValues.nodes;
		if (!vals.some((v) => v.field?.id === fid && v.iterationId === spid)) continue;
		count++;
		points += vals.find((v) => v.field?.id === pid)?.number ?? 0;
	}
	return { points, count };
}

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
		if (e instanceof FieldOptionsError)
			throw new HttpError(e.code === 'active_overlap' || e.code === 'duplicate_start' || e.code === 'unknown_id' ? 409 : 400, e.code, e.message);
		throw e;
	}
}

/** Re-read the Project's fields right before an iteration write (another request may have changed the list). */
async function freshSprintField(s: SpaceCtx): Promise<GhField> {
	const d = await s.github.graphql<{ node: GhProject | null }>(DOCS.ProjectRead, { pid: s.project.id });
	if (d.node?.fields) s.project.fields = d.node.fields;
	return sprintField(s);
}

/** GitHub's refusal of an iteration write, as a clear 409/422 carrying GitHub's message (not a bare 502). */
function iterationWriteError(e: unknown): unknown {
	if (!(e instanceof GitHubError)) return e;
	if (e.status === 422) return new HttpError(422, 'invalid', `GitHub refused the sprint dates: ${e.message}`, undefined, e.details);
	if (e.status === 409 || e.status === 502) return new HttpError(409, 'sprint_conflict', `GitHub refused the sprint change: ${e.message}`, undefined, e.details);
	return e;
}

/**
 * Write the whole iteration list (built by shared/fieldOptions, so no id is dropped) and refresh the
 * cached field. Every id that was on the field and is still in `input` must come back from GitHub:
 * if one vanished (GitHub merges iterations that share dates, clearing the Sprint of their items),
 * the previous list is written back with its ids and the request fails.
 */
async function writeIterations(s: SpaceCtx, field: GhField, input: IterationConfigInput): Promise<void> {
	const prev = iterationField(field);
	const kept = new Set(input.iterations.map((i) => i.id).filter((id): id is string => !!id));
	const expected = iterationIds(prev).filter((id) => kept.has(id));
	const send = (cfg: IterationConfigInput) =>
		s.github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(UPDATE_ITERATIONS, { input: { fieldId: field.id, iterationConfiguration: cfg } });
	let d: Awaited<ReturnType<typeof send>>;
	try {
		d = await send(input);
	} catch (e) {
		throw iterationWriteError(e);
	}
	const i = s.project.fields.nodes.findIndex((f) => f.id === field.id);
	s.project.fields.nodes[i] = d.updateProjectV2Field.projectV2Field;
	const back = new Set(iterationIds(iterationField(d.updateProjectV2Field.projectV2Field)));
	const lost = expected.filter((id) => !back.has(id));
	if (!lost.length) return;
	const restore: IterationConfigInput = {
		startDate: prev.startDate,
		duration: prev.duration,
		iterations: [...prev.completedIterations, ...prev.iterations]
			.sort((a, b) => a.startDate.localeCompare(b.startDate))
			.map((x) => ({ id: x.id, title: x.title, startDate: x.startDate, duration: x.duration }))
	};
	let restored = false;
	try {
		const r = await send(restore);
		s.project.fields.nodes[i] = r.updateProjectV2Field.projectV2Field;
		const again = new Set(iterationIds(iterationField(r.updateProjectV2Field.projectV2Field)));
		restored = lost.every((id) => again.has(id));
	} catch {
		/* reported below */
	}
	throw new HttpError(
		409,
		'sprint_ids_dropped',
		restored
			? 'GitHub dropped a sprint while saving the dates, so the previous sprint list was put back. Nothing changed; try other dates.'
			: `GitHub dropped sprint ${lost.join(', ')} while saving the dates and the previous list could not be put back; reload the space.`,
		undefined,
		{ lost, restored }
	);
}

/** Config sprint meta for iterations that no longer exist on GitHub is dropped (self-heal). */
function pruneSprintMeta(s: SpaceCtx, cfg: SpaceConfig): SpaceConfig {
	const ids = new Set(iterationIds(iterationField(fieldById(s.project, s.config.fields.sprint))));
	for (const id of Object.keys(cfg.sprints)) if (!ids.has(id)) delete cfg.sprints[id];
	return cfg;
}

const today = () => new Date().toISOString().slice(0, 10);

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
	// Read the list fresh right before writing and start after the last iteration (two quick creates
	// must not both claim the same date); on a conflict read again and retry once.
	let created: { id: string } | undefined;
	for (let attempt = 0; ; attempt++) {
		const field = await freshSprintField(s);
		const before = iterationField(field);
		const known = new Set(iterationIds(before));
		try {
			const start = nextFreeStart(before, body.start);
			await writeIterations(s, field, build(() => addIteration(before, { title: body.name, startDate: start, duration: body.duration })));
		} catch (e) {
			if (attempt === 0 && e instanceof HttpError && e.status === 409 && e.code !== 'sprint_ids_dropped') continue;
			throw e;
		}
		created = iterationIds(iterationField(fieldById(s.project, field.id)))
			.filter((id) => !known.has(id))
			.map((id) => ({ id }))[0];
		break;
	}
	if (!created) throw new HttpError(409, 'sprint_conflict', 'GitHub did not return the new sprint; reload and try again');
	const createdId = created.id;
	await updateConfig(c, s, (cfg) => {
		pruneSprintMeta(s, cfg);
		cfg.sprints[createdId] = { state: 'future', goal: null, completedAt: null };
		return cfg;
	});
	sprintsHint(c, s, createdId);
	return sprintOf(s, createdId);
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
	// Reopen (inventory 56): only a completed sprint, and only while no other sprint is active unless the board runs parallel sprints.
	if (body.state === 'active') {
		if (cur.state !== 'closed') throw conflict('Only a completed sprint can be reopened');
		const other = sprints(s).find((x) => x.state === 'active');
		if (other && !s.config.boards[0]?.parallelSprints) throw conflict(`Sprint "${other.title}" is active; complete it first`, { activeSprintId: other.id });
	}
	if (body.hidden && cur.state !== 'closed') throw conflict('Only a completed sprint can be deleted this way');
	if (body.auto && !s.config.automation.actor) throw conflict('Automatic start and complete needs an automation account: a space admin turns on "Run automation from GitHub events as me" on the Automation screen');
	const timed = body.auto !== undefined || body.startAt !== undefined || body.endAt !== undefined;
	if (body.goal !== undefined || body.state !== undefined || body.order !== undefined || body.hidden !== undefined || timed)
		await updateConfig(c, s, (cfg) => {
			const m = cfg.sprints[params.spid] ?? { state: cur.state, goal: null, completedAt: null };
			const next = { ...m };
			if (body.goal !== undefined) next.goal = body.goal ?? null;
			if (body.auto !== undefined) next.auto = body.auto || undefined;
			if (body.startAt !== undefined) next.startAt = body.startAt ?? undefined;
			if (body.endAt !== undefined) next.endAt = body.endAt ?? undefined;
			if (body.state === 'active') Object.assign(next, { state: 'active', completedAt: null, hidden: undefined });
			if (body.order !== undefined) next.order = body.order;
			if (body.hidden !== undefined) next.hidden = body.hidden || undefined;
			cfg.sprints[params.spid] = next;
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
	const cur = sprintOf(s, params.spid);
	if (cur.state !== 'future') throw conflict(`This sprint is ${cur.state}`);
	// Parallel sprints (board setting, inventory 58) let several sprints be active; GitHub iterations still may not overlap an active one.
	const parallel = !!s.config.boards[0]?.parallelSprints;
	const active = parallel ? undefined : sprints(s).find((x) => x.state === 'active' && x.id !== params.spid);
	if (active) throw conflict(`Sprint "${active.title}" is still active; complete it first`, { activeSprintId: active.id });
	const duration = durationBetween(body.start, body.end);
	if (duration < 1) throw invalid('The end date must be on or after the start date');
	// GitHub iterations are date ranges: earlier closed sprints are cut short (never overlapped, never
	// sharing a start date, every id kept), an active one refuses, later future ones move after this one.
	const field = await freshSprintField(s);
	const all = sprints(s);
	if (!all.some((x) => x.id === params.spid)) throw notFound('Sprint not found');
	const closed = new Set(all.filter((x) => x.state === 'closed').map((x) => x.id));
	const activeIds = new Set(all.filter((x) => x.state === 'active' && x.id !== params.spid).map((x) => x.id));
	const completedOn = new Map(all.filter((x) => x.state === 'closed').map((x) => [x.id, x.completedAt] as const));
	const plan = build(() => planSprintStart(iterationField(field), params.spid, { title: body.name, startDate: body.start, duration }, closed, activeIds, completedOn));
	const now = iterationField(field);
	const same = [...now.completedIterations, ...now.iterations].every((i) => {
		const x = plan.input.iterations.find((y) => y.id === i.id);
		return x && x.title === i.title && x.startDate === i.startDate && x.duration === i.duration;
	});
	if (body.auto && !s.config.automation.actor) throw conflict('Automatic complete needs an automation account: a space admin turns on "Run automation from GitHub events as me" on the Automation screen');
	if (!same) await writeIterations(s, field, plan.input);
	// Commitment (row 172): the points and item count the sprint holds as it starts, kept with its meta.
	const scanned = await scanItems(s, 10);
	const committed = sprintCommitment(s, scanned, params.spid);
	await updateConfig(c, s, (cfg) => {
		pruneSprintMeta(s, cfg);
		const prev = cfg.sprints[params.spid];
		const auto = body.auto ?? prev?.auto;
		const endAt = body.endAt !== undefined ? body.endAt : prev?.endAt;
		cfg.sprints[params.spid] = {
			state: 'active',
			goal: body.goal ?? null,
			completedAt: null,
			committed,
			...(auto ? { auto: true } : {}),
			...(body.startAt ? { startAt: body.startAt } : prev?.startAt ? { startAt: prev.startAt } : {}),
			...(endAt ? { endAt } : {})
		};
		return cfg;
	});
	sprintsHint(c, s, params.spid);
	notifySprint(c, s, session.user.login, params.spid, body.name, 'sprint_started', () => sprintPeople(s, scanned, params.spid));
	return sprintOf(s, params.spid);
});

implement('POST /spaces/:sid/sprints/:spid/complete', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const field = sprintField(s);
	const cur = sprintOf(s, params.spid);
	if (cur.state !== 'active') throw conflict(`Only the active sprint can be completed (this one is ${cur.state})`);

	let target: string | null = null;
	if (body.destination === 'new') {
		const fresh = await freshSprintField(s);
		const before = iterationField(fresh);
		const start = nextFreeStart(before, addDays(iterationEnd(cur.startDate, cur.duration), 1));
		const known = new Set(iterationIds(before));
		const n = sprints(s).length + 1;
		await writeIterations(s, fresh, build(() => addIteration(before, { title: `Sprint ${n}`, startDate: start, duration: cur.duration })));
		target = iterationIds(iterationField(fieldById(s.project, field.id))).find((id) => !known.has(id)) ?? null;
		if (!target) throw new HttpError(409, 'sprint_conflict', 'GitHub did not return the new sprint; reload and try again');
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

	// Completed early: cut the GitHub iteration so it ends today (same id), so the next sprint can
	// start today or tomorrow without overlapping it.
	const fresh = await freshSprintField(s);
	const cut = build(() => truncateIteration(iterationField(fresh), params.spid, today()));
	if (cut) await writeIterations(s, fresh, cut);

	await updateConfig(c, s, (cfg) => {
		pruneSprintMeta(s, cfg);
		const prev = cfg.sprints[params.spid];
		cfg.sprints[params.spid] = {
			state: 'closed',
			goal: prev?.goal ?? null,
			completedAt: new Date().toISOString(),
			...(prev?.committed ? { committed: prev.committed } : {}),
			...(prev?.startAt ? { startAt: prev.startAt } : {}),
			...(prev?.endAt ? { endAt: prev.endAt } : {})
		};
		if (target && !cfg.sprints[target]) cfg.sprints[target] = { state: 'future', goal: null, completedAt: null };
		return cfg;
	});
	sprintsHint(c, s, params.spid);
	notifySprint(c, s, session.user.login, params.spid, cur.title, 'sprint_completed', () => sprintPeople(s, scanned, params.spid));
	return { openItemIds, target, sprint: sprintOf(s, params.spid), cursor: null };
});
