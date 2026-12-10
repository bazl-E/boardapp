// Work log in mock mode (wave 5, batch G), like the Worker: entries are comments with the marker, the totals live in
// three NUMBER custom fields (hours) that appear in the space the first time someone logs work or sets an estimate,
// and every write recounts the totals from the entries.
import type { Comment, CustomField, ReportWorklog, TimeTotals, WorklogEntry } from '@boardapp/shared';
import { fromHours, parseWorklog, recount, toHours, totalsMatch, worklogBody } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import { ME } from '../mock/seed';
import { MOCK_CUSTOM_FIELDS } from './mock-custom';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type WithTime = { timeFields?: boolean };

/** The time fields once they exist in a mock space. */
export const MOCK_TIME_FIELDS: CustomField[] = [
	{ id: 'F_est', name: 'Original estimate', dataType: 'NUMBER' },
	{ id: 'F_spent', name: 'Time spent', dataType: 'NUMBER' },
	{ id: 'F_rem', name: 'Remaining', dataType: 'NUMBER' }
];
const ID = { estimate: 'F_est', spent: 'F_spent', remaining: 'F_rem' } as const;

export function installWorklogMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	const hasFields = (sid: string) => !!(server.st(sid) as WithTime).timeFields;

	const fieldsRoute = r['GET /spaces/:sid/custom-fields']!;
	r['GET /spaces/:sid/custom-fields'] = (i) => {
		const out = fieldsRoute(i) as { fields: CustomField[] };
		if (!hasFields(i.params.sid!)) return out;
		const extra = MOCK_TIME_FIELDS.filter((t) => !out.fields.some((f) => f.id === t.id));
		return { fields: [...out.fields, ...structuredClone(extra)] };
	};

	const isAdmin = (sid: string) => server.st(sid).permission === 'admin';
	const entriesOf = (list: Comment[], admin: boolean): WorklogEntry[] =>
		list
			.flatMap((c): WorklogEntry[] => {
				const p = parseWorklog(c.body);
				if (!p) return [];
				const mine = c.author?.login === ME.login;
				return [{ id: c.id, author: c.author, minutes: p.meta.m, started: p.meta.d, remaining: p.meta.r ?? null, note: p.note, createdAt: c.createdAt, updatedAt: c.updatedAt, canEdit: c.viewerCanUpdate && (mine || admin) }];
			})
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	const stored = (custom: Record<string, string | number> | undefined): TimeTotals => {
		const n = (id: string) => (typeof custom?.[id] === 'number' ? fromHours(custom[id] as number) : null);
		return { estimate: n(ID.estimate), spent: n(ID.spent), remaining: n(ID.remaining) };
	};
	const find = (iid: string) => {
		const { s, it } = server.findItem(iid);
		return { s, it, list: (s.comments[it.id] ??= []), admin: isAdmin(s.space.id) };
	};
	const requireLog = (s: ReturnType<typeof find>['s']) => {
		if (s.permission === 'read') throw new MockError(403, 'forbidden', 'Logging work needs write access to this space');
	};
	const ensure = (s: ReturnType<typeof find>['s']): string[] => {
		if ((s as WithTime).timeFields) return [];
		(s as WithTime).timeFields = true;
		// Like CreateField on GitHub: the fields join the space's list (the settings mock serves that list).
		const own = ((s as { customFields?: CustomField[] }).customFields ??= structuredClone(MOCK_CUSTOM_FIELDS));
		own.push(...structuredClone(MOCK_TIME_FIELDS).filter((t) => !own.some((f) => f.id === t.id)));
		return MOCK_TIME_FIELDS.map((f) => f.name);
	};
	/** Recount and store the totals on the item (hours, like the fields). */
	const settle = (f: ReturnType<typeof find>, estimate: number | null): TimeTotals => {
		const c = recount(entriesOf(f.list, f.admin), estimate);
		const custom = { ...(f.it.custom ?? {}) };
		const put = (id: string, m: number | null, zeroEmpty = false) => {
			if (m === null || (zeroEmpty && m === 0)) delete custom[id];
			else custom[id] = toHours(m);
		};
		put(ID.estimate, estimate);
		put(ID.spent, c.spent, true);
		put(ID.remaining, c.remaining);
		f.it.custom = Object.keys(custom).length ? custom : undefined;
		server.touch(f.s, f.it);
		server.emit(f.s.space.id, { t: 'comments', itemId: f.it.id, by: ME.login, at: new Date().toISOString() });
		return { estimate, ...c };
	};
	const hoursOf = (t: TimeTotals) => ({ spent: t.spent === null ? null : toHours(t.spent), remaining: t.remaining === null ? null : toHours(t.remaining) });
	const now = () => new Date().toISOString();
	const year = () => new Date().getUTCFullYear();
	const bodyOf = (b: any, author: string) => worklogBody({ m: b.minutes, d: b.started, ...(typeof b.remaining === 'number' ? { r: b.remaining } : {}), a: author }, b.note ?? '', year());
	const check = (b: any) => {
		if (!Number.isInteger(b.minutes) || b.minutes < 1) throw new MockError(400, 'invalid', 'minutes must be a whole number above 0');
		if (typeof b.started !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.started)) throw new MockError(400, 'invalid', 'started must be YYYY-MM-DD');
	};
	const editable = (f: ReturnType<typeof find>, cid: string) => {
		const e = entriesOf(f.list, f.admin).find((x) => x.id === cid);
		if (!e) throw new MockError(404, 'not_found', 'No such work log entry on this item');
		if (!e.canEdit) throw new MockError(403, 'forbidden', 'You can change only your own work log entries (space admins can change any)');
		return e;
	};

	r['GET /items/:iid/worklog'] = ({ params }) => {
		const f = find(params.iid!);
		const entries = entriesOf(f.list, f.admin);
		const totals = stored(f.it.custom);
		const has = hasFields(f.s.space.id);
		return { entries, totals, counted: recount(entries, totals.estimate), fields: { estimate: has, spent: has, remaining: has }, canLog: f.s.permission !== 'read', canAdmin: f.admin };
	};
	r['POST /items/:iid/worklog'] = ({ params, body }) => {
		const f = find(params.iid!);
		requireLog(f.s);
		check(body);
		const created = ensure(f.s);
		const before = stored(f.it.custom);
		const prior = recount(entriesOf(f.list, f.admin), before.estimate);
		const c: Comment = { id: `C_wl_${Math.random().toString(36).slice(2, 10)}`, author: structuredClone(ME), body: bodyOf(body, ME.login), bodyHTML: '', createdAt: now(), updatedAt: now(), viewerCanUpdate: true, viewerCanDelete: true };
		f.list.push(c);
		const totals = settle(f, before.estimate);
		return { entry: entriesOf(f.list, f.admin).find((e) => e.id === c.id) ?? null, totals, recounted: !totalsMatch(hoursOf(before), prior), created };
	};
	r['PATCH /items/:iid/worklog/:cid'] = ({ params, body }) => {
		const f = find(params.iid!);
		requireLog(f.s);
		check(body);
		const e = editable(f, params.cid!);
		const before = stored(f.it.custom);
		const c = f.list.find((x) => x.id === params.cid)!;
		c.body = bodyOf(body, e.author?.login ?? ME.login);
		c.updatedAt = now();
		const totals = settle(f, before.estimate);
		return { entry: entriesOf(f.list, f.admin).find((x) => x.id === c.id) ?? null, totals, recounted: false, created: ensure(f.s) };
	};
	r['DELETE /items/:iid/worklog/:cid'] = ({ params }) => {
		const f = find(params.iid!);
		requireLog(f.s);
		editable(f, params.cid!);
		const before = stored(f.it.custom);
		f.s.comments[f.it.id] = f.list.filter((x) => x.id !== params.cid);
		const totals = settle({ ...f, list: f.s.comments[f.it.id]! }, before.estimate);
		return { entry: null, totals, recounted: false, created: [] };
	};
	r['PUT /items/:iid/estimate'] = ({ params, body }) => {
		const f = find(params.iid!);
		requireLog(f.s);
		const created = ensure(f.s);
		const totals = settle(f, body.minutes ?? null);
		return { entry: null, totals, recounted: false, created };
	};
	r['POST /items/:iid/worklog/recount'] = ({ params }) => {
		const f = find(params.iid!);
		if (!f.admin) throw new MockError(403, 'forbidden', 'Only space admins can recount the time totals');
		const before = stored(f.it.custom);
		const prior = recount(entriesOf(f.list, f.admin), before.estimate);
		const totals = settle(f, before.estimate);
		return { entry: null, totals, recounted: !totalsMatch(hoursOf(before), prior), created: ensure(f.s) };
	};
	r['GET /spaces/:sid/worklog'] = ({ params }) => {
		const s = server.st(params.sid!);
		const entries: ReportWorklog[] = [];
		for (const it of s.items) {
			if ((it as { archived?: boolean }).archived) continue;
			for (const c of s.comments[it.id] ?? []) {
				const p = parseWorklog(c.body);
				if (p && c.author) entries.push({ itemId: it.id, key: it.key, title: it.title, sprintId: it.sprintId, login: c.author.login, minutes: p.meta.m, started: p.meta.d });
			}
		}
		return { entries, partial: false };
	};
}
