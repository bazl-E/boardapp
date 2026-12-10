/**
 * Automatic sprint start and complete (gap row 165), run by the hourly cron.
 *
 * The cron has no signed-in person, so it acts ONLY as the space's consenting automation account (the admin who
 * turned on "Run automation from GitHub events as me", see automation.ts), with that person's own live session,
 * through the normal routes (so every permission and workflow check applies). Spaces without consent are never
 * touched; the sprint dialog tells people that automatic start needs it.
 *
 * Completing moves open items to the backlog, like the Complete sprint dialog's default. Each run does at most
 * one sprint action, within a small GitHub budget; a completion whose scan does not finish moves what it found
 * and is picked up again next hour (the sprint is still active and still due).
 */
import type { SpaceDetail, Sprint } from '@boardapp/shared/domain';
import { dueSprintAction, sprintLastDay } from '@boardapp/shared/sprintAuto';
import type { Env, Session } from './env';
import { actorSession, logAutomation } from './automation';
import { callRoute } from './mcp/server';

/** Spaces checked per hourly run (each check is one space load as its automation account). */
export const MAX_SPRINT_SPACES = 3;

type Call = (session: Session, key: string, params: Record<string, string>, body?: unknown) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const noCtx: ExecutionContext = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

export async function runSprintAutomation(env: Env, now = Date.now(), ctx: ExecutionContext = noCtx, call?: Call): Promise<number> {
	const invoke: Call = call ?? ((session, key, params, body) => callRoute(env, ctx, session, key as never, params, {}, body));
	const rows = await env.DB.prepare('select space_id from automation_consent order by random() limit ?1').bind(MAX_SPRINT_SPACES).all<{ space_id: string }>();
	let done = 0;
	for (const { space_id: sid } of rows.results) {
		const actor = await actorSession(env, sid);
		if (!('session' in actor)) continue; // no consent or no live session: nothing scheduled can run (logged only when due)
		const res = await invoke(actor.session, 'GET /spaces/:sid', { sid });
		if (!res.ok) continue;
		const space = (await res.json()) as SpaceDetail;
		const action = dueSprintAction(space.sprints, now, !!space.config.boards[0]?.parallelSprints);
		if (!action) continue;
		const event = `Sprint "${action.sprint.title}" ${action.kind === 'start' ? 'start' : 'end'} time reached`;
		if (space.config.automation.actor?.login?.toLowerCase() !== actor.consent.login.toLowerCase()) {
			await logAutomation(env, sid, event, 'skipped', `the space settings no longer name ${actor.consent.login} as the automation account`);
			continue;
		}
		if (space.viewerPermission === 'read') {
			await logAutomation(env, sid, event, 'skipped', `${actor.consent.login} no longer has write access to the Project`);
			continue;
		}
		const detail = action.kind === 'start' ? await start(invoke, actor.session, sid, action.sprint) : await complete(invoke, actor.session, sid, action.sprint);
		await logAutomation(env, sid, event, detail.ok ? 'done' : 'skipped', detail.text);
		done++;
		break; // one sprint action per run keeps the run inside the subrequest budget
	}
	return done;
}

async function errorText(r: { status: number; json: () => Promise<unknown> }): Promise<string> {
	try {
		const b = (await r.json()) as { error?: { message?: string }; message?: string };
		return (b.error?.message ?? b.message ?? `failed (${r.status})`).slice(0, 200);
	} catch {
		return `failed (${r.status})`;
	}
}

async function start(invoke: Call, session: Session, sid: string, sp: Sprint): Promise<{ ok: boolean; text: string }> {
	const r = await invoke(session, 'POST /spaces/:sid/sprints/:spid/start', { sid, spid: sp.id }, {
		name: sp.title,
		start: sp.startDate,
		end: sprintLastDay(sp),
		goal: sp.goal ?? null,
		auto: true,
		...(sp.startAt ? { startAt: sp.startAt } : {}),
		...(sp.endAt ? { endAt: sp.endAt } : {})
	});
	return r.ok ? { ok: true, text: `started ${sp.title}` } : { ok: false, text: `could not start: ${await errorText(r)}` };
}

async function complete(invoke: Call, session: Session, sid: string, sp: Sprint): Promise<{ ok: boolean; text: string }> {
	const r = await invoke(session, 'POST /spaces/:sid/sprints/:spid/complete', { sid, spid: sp.id }, { destination: 'backlog' });
	if (!r.ok) return { ok: false, text: `could not complete: ${await errorText(r)}` };
	const out = (await r.json()) as { openItemIds: string[]; cursor?: string | null };
	let moved = 0;
	let failed = 0;
	const ids = out.openItemIds;
	for (let i = 0; i < ids.length; i += 10) {
		const ops = ids.slice(i, i + 10).map((itemId) => ({ op: 'field', itemId, write: { field: 'sprint', value: null } }));
		const b = await invoke(session, 'POST /batch', {}, { sid, ops });
		if (!b.ok) {
			failed += ops.length;
			continue;
		}
		const res = (await b.json()) as { results: { ok: boolean }[] };
		for (const x of res.results) x.ok ? moved++ : failed++;
	}
	if (out.cursor) return { ok: true, text: `moved ${moved} open items to the backlog; ${sp.title} finishes next hour` };
	return { ok: true, text: `completed ${sp.title}, ${moved} open ${moved === 1 ? 'item' : 'items'} moved to the backlog${failed ? `, ${failed} could not be moved` : ''}` };
}
