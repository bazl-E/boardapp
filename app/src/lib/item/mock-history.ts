// History events in mock mode (row 90): like GitHub's issue timeline, the mock records assignee, label, title,
// version, close / reopen and parent changes. Each write route is wrapped: the item is read before and after,
// and the differences become events on the mock item (`events`, kept in the mock's session snapshot).
// Like the Worker's D1 log (batch G), Project field changes other than status (priority, points, sprint, due date,
// start date, estimate, custom fields) become `field` events, with names as people read them.
import type { CustomField, ItemHistoryEvent } from '@boardapp/shared';
import { formatDuration, fromHours } from '@boardapp/shared';
import type { MockServer } from '../mock/mockServer';
import { ME, USERS } from '../mock/seed';
import { MOCK_CUSTOM_FIELDS, START_FIELD } from './mock-custom';
import { MOCK_TIME_FIELDS } from './mock-worklog';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type Snap = {
	assignees: string[];
	labels: string[];
	title: string;
	milestone: string | null;
	state: string;
	stateReason: string | null;
	parentId: string | null;
	priorityId: string | null;
	sprintId: string | null;
	points: number | null;
	dueDate: string | null;
	custom: Record<string, string | number>;
};
/** Custom fields a mock space may have (Time spent and Remaining are not recorded, as in the Worker). */
const FIELDS: CustomField[] = [...MOCK_CUSTOM_FIELDS, START_FIELD, MOCK_TIME_FIELDS[0]!];
type WithEvents = { events?: ItemHistoryEvent[] };

const installed = new WeakSet<MockServer>();

export function installHistoryMock(server: MockServer): void {
	if (installed.has(server)) return;
	installed.add(server);
	const r = server.routes as Record<string, Route>;
	// toItem spreads the mock item, so keep the recorded events out of list and write responses
	// (only the item detail routes below carry them, like the Worker).
	const toItem = server.toItem.bind(server);
	server.toItem = (...a: Parameters<MockServer['toItem']>) => {
		const o = toItem(...a) as ReturnType<MockServer['toItem']> & WithEvents;
		delete o.events;
		return o;
	};
	const find = (iid: string | undefined) => {
		try {
			return iid ? server.findItem(iid) : null;
		} catch {
			return null;
		}
	};
	const snap = (iid: string | undefined): Snap | null => {
		const f = find(iid);
		if (!f) return null;
		const it = f.it;
		return {
			assignees: it.assignees.map((a) => a.login),
			labels: it.labels.map((l) => l.name),
			title: it.title,
			milestone: it.milestone,
			state: it.state,
			stateReason: it.stateReason,
			parentId: it.parentId,
			priorityId: it.priorityId,
			sprintId: it.sprintId,
			points: it.points,
			dueDate: it.dueDate,
			custom: { ...(it.custom ?? {}) }
		};
	};
	const keyOf = (id: string | null) => (id ? (find(id)?.it.key ?? id) : null);
	const record = (iid: string | undefined, before: Snap | null) => {
		const after = snap(iid);
		const f = find(iid);
		if (!before || !after || !f) return;
		const at = new Date().toISOString();
		const actor = { login: ME.login, avatarUrl: ME.avatarUrl ?? null };
		const out: ItemHistoryEvent[] = [];
		const ev = (kind: ItemHistoryEvent['kind'], from: string | null, to: string | null, field?: string) => out.push({ kind, at, actor, from, to, ...(field ? { field } : {}) });
		const fieldEv = (field: string, from: string | null, to: string | null) => from !== to && ev('field', from, to, field);
		const prio = (id: string | null) => (id ? (f.s.priorities.find((p) => p.id === id)?.name ?? id) : null);
		const sprint = (id: string | null) => (id ? (f.s.sprints.find((p) => p.id === id)?.title ?? id) : null);
		fieldEv('Priority', prio(before.priorityId), prio(after.priorityId));
		fieldEv('Story points', before.points === null ? null : String(before.points), after.points === null ? null : String(after.points));
		fieldEv('Sprint', sprint(before.sprintId), sprint(after.sprintId));
		fieldEv('Due date', before.dueDate, after.dueDate);
		for (const cf of FIELDS) {
			const text = (v: string | number | undefined) => {
				if (v === undefined || v === '') return null;
				if (cf.id === 'F_est') return formatDuration(fromHours(Number(v)));
				if (cf.dataType === 'SINGLE_SELECT') return cf.options?.find((o) => o.id === v)?.name ?? String(v);
				return String(v);
			};
			fieldEv(cf.name, text(before.custom[cf.id]), text(after.custom[cf.id]));
		}
		for (const a of after.assignees) if (!before.assignees.includes(a)) ev('assigned', null, a);
		for (const a of before.assignees) if (!after.assignees.includes(a)) ev('unassigned', a, null);
		for (const l of after.labels) if (!before.labels.includes(l)) ev('labeled', null, l);
		for (const l of before.labels) if (!after.labels.includes(l)) ev('unlabeled', l, null);
		if (after.title !== before.title) ev('renamed', before.title, after.title);
		if (after.milestone !== before.milestone) {
			if (before.milestone) ev('demilestoned', before.milestone, null);
			if (after.milestone) ev('milestoned', null, after.milestone);
		}
		if (after.state !== before.state) {
			if (after.state === 'CLOSED') ev('closed', null, after.stateReason ?? 'COMPLETED');
			else ev('reopened', null, null);
		}
		if (after.parentId !== before.parentId) {
			if (before.parentId) ev('parentRemoved', keyOf(before.parentId), null);
			if (after.parentId) ev('parentAdded', null, keyOf(after.parentId));
		}
		if (out.length) (f.it as WithEvents).events = [...((f.it as WithEvents).events ?? []), ...out];
	};
	const wrap = (route: string, idOf: (i: Parameters<Route>[0]) => string | undefined) => {
		const h = r[route];
		if (!h) return;
		r[route] = (i) => {
			const id = idOf(i);
			const before = snap(id);
			const out = h(i);
			record(id, before);
			return out;
		};
	};
	wrap('PATCH /items/:iid', (i) => i.params.iid);
	wrap('PATCH /items/:iid/fields', (i) => i.params.iid);
	wrap('POST /items/:iid/rank', (i) => i.params.iid);
	wrap('POST /items/:iid/close', (i) => i.params.iid);
	wrap('POST /items/:iid/children', (i) => i.body?.childId);
	wrap('DELETE /items/:iid/children/:cid', (i) => i.params.cid);
	wrap('PUT /items/:iid/start-date', (i) => i.params.iid);
	wrap('PUT /items/:iid/custom/:fid', (i) => i.params.iid);
	wrap('PUT /items/:iid/estimate', (i) => i.params.iid);
	// Bulk changes: every item the ops name.
	const batch = r['POST /batch'];
	if (batch)
		r['POST /batch'] = (i) => {
			const ids = [...new Set(((i.body?.ops ?? []) as { itemId?: string }[]).map((o) => o.itemId).filter((x): x is string => !!x))];
			const before = new Map(ids.map((id) => [id, snap(id)]));
			const out = batch(i);
			for (const id of ids) record(id, before.get(id) ?? null);
			return out;
		};

	// Seed: APP-7 has some history from before this session.
	const seed = find('I_7');
	if (seed && !(seed.it as WithEvents).events) {
		const riya = USERS.find((u) => u.login === 'riya-k') ?? ME;
		const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
		(seed.it as WithEvents).events = [
			{ kind: 'renamed', at: day(6), actor: { login: riya.login, avatarUrl: riya.avatarUrl ?? null }, from: 'Token expiry loop', to: seed.it.title },
			{ kind: 'labeled', at: day(5), actor: { login: riya.login, avatarUrl: riya.avatarUrl ?? null }, from: null, to: 'backend' }
		];
	}

	const withEvents = (h: Route | undefined): Route | undefined =>
		h &&
		((i) => {
			const d = h(i) as { id: string };
			const f = find(d.id);
			return { ...d, events: structuredClone((f?.it as WithEvents | undefined)?.events ?? []) };
		});
	r['GET /items/:iid'] = withEvents(r['GET /items/:iid'])!;
	const byNumber = r['GET /spaces/:sid/items/by-number/:n'];
	if (byNumber) r['GET /spaces/:sid/items/by-number/:n'] = withEvents(byNumber)!;
}
