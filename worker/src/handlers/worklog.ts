// Work log and time tracking (wave 5, batch G). Each entry is a GitHub comment on the issue with a hidden marker
// (shared/src/worklog.ts); the totals live in three Project NUMBER fields (hours): Original estimate, Time spent and
// Remaining, created the first time someone with write access logs work or sets an estimate.
//
// The comments are the source of truth. Every write recounts the totals from all entries (so two people logging at
// once never lose an entry: each is its own comment), writes them, then reads the entries once more and writes again
// when someone else logged in between.
import {
	formatDuration,
	fromHours,
	parseWorklog,
	recount,
	TIME_FIELD_KEYS,
	TIME_FIELDS,
	timeFieldKey,
	toHours,
	totalsMatch,
	WORKLOG_REPORT_MAX_ITEMS,
	worklogBody,
	type ReportWorklog,
	type TimeFieldKey,
	type TimeTotals,
	type WorklogEntry
} from '@boardapp/shared/worklog';
import type { Context } from 'hono';
import { hint, itemsHint } from '../ctx';
import type { AppEnv, Session } from '../env';
import { forbidden, notFound } from '../errors';
import { recordFieldChanges } from '../field-history';
import { addNumberWrite, MutationBuilder } from '../gql';
import { DOCS } from '../gql-docs';
import { implement } from '../routes';
import { loadSpace, permissionOf, requireIssue, requireProjectItem, toItem, type GhField, type GhValues, type SpaceCtx } from '../space';
import { scanPages } from './items-scan';

interface GhWlComment {
	id: string;
	body: string;
	createdAt: string;
	updatedAt: string;
	viewerCanUpdate: boolean;
	viewerCanDelete: boolean;
	author: { login: string; avatarUrl: string | null } | null;
}

/** Comment pages (100 each) read per item: entries past 1,000 comments are not counted. */
const MAX_COMMENT_PAGES = 10;
/** Project item pages the time report scans for items with time logged. */
const REPORT_SCAN_PAGES = 10;

async function readComments(s: SpaceCtx, iid: string): Promise<GhWlComment[]> {
	const out: GhWlComment[] = [];
	let after: string | null = null;
	for (let page = 0; page < MAX_COMMENT_PAGES; page++) {
		const d: { node: { comments: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GhWlComment[] } } | null } = await s.github.graphql(DOCS.WorklogComments, { id: iid, after });
		const conn = d.node?.comments;
		if (!conn) throw notFound('Item not found');
		out.push(...conn.nodes);
		if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) break;
		after = conn.pageInfo.endCursor;
	}
	return out;
}

/** Work log entries among the comments, oldest first. `admin`: space admins may change anyone's entry. */
export function entriesOf(comments: GhWlComment[], me: string, admin: boolean): WorklogEntry[] {
	const out: WorklogEntry[] = [];
	for (const c of comments) {
		const p = parseWorklog(c.body);
		if (!p) continue;
		const mine = !!c.author && c.author.login.toLowerCase() === me.toLowerCase();
		out.push({
			id: c.id,
			author: c.author ? { login: c.author.login, avatarUrl: c.author.avatarUrl } : null,
			minutes: p.meta.m,
			started: p.meta.d,
			remaining: p.meta.r ?? null,
			note: p.note,
			createdAt: c.createdAt,
			updatedAt: c.updatedAt,
			canEdit: c.viewerCanUpdate && (mine || admin)
		});
	}
	return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The time fields of the space's Project, by key (found by name, NUMBER fields only). */
export function timeFields(fields: GhField[]): Partial<Record<TimeFieldKey, string>> {
	const out: Partial<Record<TimeFieldKey, string>> = {};
	for (const f of fields) {
		const k = timeFieldKey(f);
		if (k && !out[k]) out[k] = f.id;
	}
	return out;
}

/** The stored totals of a Project item, in minutes. */
export function storedTotals(values: GhValues, ids: Partial<Record<TimeFieldKey, string>>): TimeTotals {
	const num = (fid: string | undefined) => {
		if (!fid) return null;
		const v = values.fieldValues.nodes.find((n) => n.field?.id === fid && typeof n.number === 'number');
		return v ? fromHours(v.number!) : null;
	};
	return { estimate: num(ids.estimate), spent: num(ids.spent), remaining: num(ids.remaining) };
}

interface Ctx {
	s: SpaceCtx;
	iid: string;
	values: GhValues;
	admin: boolean;
	canLog: boolean;
	ids: Partial<Record<TimeFieldKey, string>>;
}

async function context(c: Context<AppEnv>, session: Session, sid: string, iid: string): Promise<Ctx> {
	const s = await loadSpace(c, session, sid, [iid]);
	const values = requireProjectItem(s, requireIssue(s, iid));
	const perm = permissionOf(s.project, session);
	return { s, iid, values, admin: perm === 'admin', canLog: perm !== 'read', ids: timeFields(s.project.fields.nodes) };
}

function requireLog(x: Ctx): void {
	if (!x.canLog) throw forbidden('Logging work needs write access to this space');
}

/** Create the time fields the Project does not have yet. Returns the names made. */
async function ensureFields(x: Ctx): Promise<string[]> {
	const made: string[] = [];
	for (const k of TIME_FIELD_KEYS) {
		if (x.ids[k]) continue;
		const d = await x.s.github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(DOCS.CreateField, {
			input: { projectId: x.s.project.id, dataType: 'NUMBER', name: TIME_FIELDS[k] }
		});
		const f = d.createProjectV2Field.projectV2Field;
		x.ids[k] = f.id;
		x.s.project.fields.nodes.push(f);
		made.push(TIME_FIELDS[k]);
	}
	return made;
}

/** Write the totals (minutes) that differ from the stored ones, in one mutation. */
async function writeTotals(x: Ctx, stored: TimeTotals, next: Partial<TimeTotals>): Promise<void> {
	const mb = new MutationBuilder();
	for (const k of ['estimate', 'spent', 'remaining'] as const) {
		if (!(k in next) || !x.ids[k]) continue;
		const v = next[k] ?? null;
		// Time spent 0 is shown as empty (no entries); remaining 0 is a real value (the work is done).
		const want = v === null || (k === 'spent' && v === 0) ? null : toHours(v);
		const have = stored[k] === null ? null : toHours(stored[k]!);
		if (want !== have) addNumberWrite(mb, k, x.s.project.id, x.values.id, x.ids[k]!, want);
	}
	if (mb.size) await x.s.github.graphql(mb.build('SetTimeFields'), mb.vars);
}

/**
 * Recount from the comments and write the totals. Then read the entries once more: when someone logged, edited or
 * deleted an entry meanwhile, write the newer totals (two people logging at once never lose an entry or its time).
 */
async function settle(x: Ctx, stored: TimeTotals, estimate: number | null, me: string): Promise<{ entries: WorklogEntry[]; totals: TimeTotals }> {
	let entries = entriesOf(await readComments(x.s, x.iid), me, x.admin);
	let counted = recount(entries, estimate);
	await writeTotals(x, stored, { estimate, ...counted });
	const written: TimeTotals = { estimate, ...counted };
	const again = entriesOf(await readComments(x.s, x.iid), me, x.admin);
	const sig = (l: WorklogEntry[]) => l.map((e) => `${e.id}:${e.minutes}:${e.remaining}`).join(',');
	if (sig(again) !== sig(entries)) {
		entries = again;
		counted = recount(entries, estimate);
		await writeTotals(x, written, counted);
	}
	return { entries, totals: { estimate, ...counted } };
}

function hints(c: Context<AppEnv>, x: Ctx, session: Session) {
	hint(c, x.s.row.id, { t: 'comments', itemId: x.iid, by: session.user.login, at: new Date().toISOString() });
	itemsHint(c, x.s.row.id, session, [x.iid]);
}

const thisYear = () => new Date().getUTCFullYear();

implement('GET /items/:iid/worklog', async (c, { params, query, session }) => {
	const x = await context(c, session, query.sid, params.iid);
	const entries = entriesOf(await readComments(x.s, params.iid), session.user.login, x.admin);
	const totals = storedTotals(x.values, x.ids);
	return {
		entries,
		totals,
		counted: recount(entries, totals.estimate),
		fields: { estimate: !!x.ids.estimate, spent: !!x.ids.spent, remaining: !!x.ids.remaining },
		canLog: x.canLog,
		canAdmin: x.admin
	};
});

implement('POST /items/:iid/worklog', async (c, { params, body, session }) => {
	const x = await context(c, session, body.sid, params.iid);
	requireLog(x);
	const created = await ensureFields(x);
	const stored = storedTotals(x.values, x.ids);
	const text = worklogBody({ m: body.minutes, d: body.started, ...(typeof body.remaining === 'number' ? { r: body.remaining } : {}), a: session.user.login }, body.note ?? '', thisYear());
	const d = await x.s.github.graphql<{ addComment: { commentEdge: { node: GhWlComment } } }>(DOCS.AddComment, { id: params.iid, body: text });
	const newId = d.addComment.commentEdge.node.id;
	const { entries, totals } = await settle(x, stored, stored.estimate, session.user.login);
	// Did the stored totals match the entries before this one? If not, they were just recounted.
	const before = recount(entries.filter((e) => e.id !== newId), stored.estimate);
	hints(c, x, session);
	return { entry: entries.find((e) => e.id === newId) ?? null, totals, recounted: !totalsMatch(hoursOf(stored), before), created };
});

/** Stored totals (minutes) as the hours the fields hold, for totalsMatch. */
const hoursOf = (t: TimeTotals) => ({ spent: t.spent === null ? null : toHours(t.spent), remaining: t.remaining === null ? null : toHours(t.remaining) });

/** The entry `cid` of the item, when the person may change it. */
async function editable(x: Ctx, cid: string, me: string): Promise<{ entry: WorklogEntry; entries: WorklogEntry[] }> {
	const entries = entriesOf(await readComments(x.s, x.iid), me, x.admin);
	const entry = entries.find((e) => e.id === cid);
	if (!entry) throw notFound('No such work log entry on this item');
	if (!entry.canEdit) throw forbidden('You can change only your own work log entries (space admins can change any)');
	return { entry, entries };
}

implement('PATCH /items/:iid/worklog/:cid', async (c, { params, body, session }) => {
	const x = await context(c, session, body.sid, params.iid);
	requireLog(x);
	const { entry, entries: prior } = await editable(x, params.cid, session.user.login);
	const created = await ensureFields(x);
	const stored = storedTotals(x.values, x.ids);
	const author = entry.author?.login ?? session.user.login;
	const text = worklogBody({ m: body.minutes, d: body.started, ...(typeof body.remaining === 'number' ? { r: body.remaining } : {}), a: author }, body.note ?? '', thisYear());
	await x.s.github.graphql(DOCS.EditComment, { id: params.cid, body: text });
	const { entries, totals } = await settle(x, stored, stored.estimate, session.user.login);
	hints(c, x, session);
	return { entry: entries.find((e) => e.id === params.cid) ?? null, totals, recounted: !totalsMatch(hoursOf(stored), recount(prior, stored.estimate)), created };
});

implement('DELETE /items/:iid/worklog/:cid', async (c, { params, query, session }) => {
	const x = await context(c, session, query.sid, params.iid);
	requireLog(x);
	const { entries: prior } = await editable(x, params.cid, session.user.login);
	const created = await ensureFields(x);
	const stored = storedTotals(x.values, x.ids);
	await x.s.github.graphql(DOCS.DeleteComment, { id: params.cid });
	const { totals } = await settle(x, stored, stored.estimate, session.user.login);
	hints(c, x, session);
	return { entry: null, totals, recounted: !totalsMatch(hoursOf(stored), recount(prior, stored.estimate)), created };
});

implement('PUT /items/:iid/estimate', async (c, { params, body, session }) => {
	const x = await context(c, session, body.sid, params.iid);
	requireLog(x);
	const created = await ensureFields(x);
	const stored = storedTotals(x.values, x.ids);
	const { totals } = await settle(x, stored, body.minutes, session.user.login);
	await recordFieldChanges(c.env, x.s.row.id, params.iid, session, [
		stored.estimate === body.minutes
			? null
			: { field: TIME_FIELDS.estimate, from: stored.estimate === null ? null : formatDuration(stored.estimate), to: body.minutes === null ? null : formatDuration(body.minutes) }
	]);
	hints(c, x, session);
	return { entry: null, totals, recounted: false, created };
});

implement('POST /items/:iid/worklog/recount', async (c, { params, body, session }) => {
	const x = await context(c, session, body.sid, params.iid);
	if (!x.admin) throw forbidden('Only space admins can recount the time totals');
	const created = await ensureFields(x);
	const stored = storedTotals(x.values, x.ids);
	const prior = entriesOf(await readComments(x.s, params.iid), session.user.login, true);
	const { totals } = await settle(x, stored, stored.estimate, session.user.login);
	itemsHint(c, x.s.row.id, session, [params.iid]);
	return { entry: null, totals, recounted: !totalsMatch(hoursOf(stored), recount(prior, stored.estimate)), created };
});

/* ---------- time report ---------- */

interface ReportNode {
	id: string;
	comments: { totalCount: number; nodes: { body: string; createdAt: string; author: { login: string } | null }[] };
}

implement('GET /spaces/:sid/worklog', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const ids = timeFields(s.project.fields.nodes);
	if (!ids.spent) return { entries: [], partial: false };
	const scan = await scanPages(s, REPORT_SCAN_PAGES);
	const logged = scan.items
		.filter((it) => it.values.fieldValues.nodes.some((v) => v.field?.id === ids.spent && (v.number ?? 0) > 0))
		.map((it) => toItem(s.config, s.keyRepos, it.issue, it.values));
	let partial = !!scan.cursor || logged.length > WORKLOG_REPORT_MAX_ITEMS;
	const items = logged.slice(0, WORKLOG_REPORT_MAX_ITEMS);
	const byId = new Map(items.map((i) => [i.id, i]));
	const entries: ReportWorklog[] = [];
	for (let i = 0; i < items.length; i += 100) {
		const d = await s.github.graphql<{ nodes: (ReportNode | null)[] }>(DOCS.WorklogReport, { ids: items.slice(i, i + 100).map((x) => x.id) }, { allowPartial: true });
		for (const n of d?.nodes ?? []) {
			const it = n?.id ? byId.get(n.id) : undefined;
			if (!n || !it) continue;
			if (n.comments.totalCount > n.comments.nodes.length) partial = true;
			for (const cm of n.comments.nodes) {
				const p = parseWorklog(cm.body);
				if (!p || !cm.author) continue;
				entries.push({ itemId: it.id, key: it.key, title: it.title, sprintId: it.sprintId, login: cm.author.login, minutes: p.meta.m, started: p.meta.d });
			}
		}
	}
	return { entries, partial };
});
