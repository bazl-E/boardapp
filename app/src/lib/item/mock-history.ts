// History events in mock mode (row 90): like GitHub's issue timeline, the mock records assignee, label, title,
// version, close / reopen and parent changes. Each write route is wrapped: the item is read before and after,
// and the differences become events on the mock item (`events`, kept in the mock's session snapshot).
import type { ItemHistoryEvent } from '@boardapp/shared';
import type { MockServer } from '../mock/mockServer';
import { ME, USERS } from '../mock/seed';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type Snap = { assignees: string[]; labels: string[]; title: string; milestone: string | null; state: string; stateReason: string | null; parentId: string | null };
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
		return { assignees: it.assignees.map((a) => a.login), labels: it.labels.map((l) => l.name), title: it.title, milestone: it.milestone, state: it.state, stateReason: it.stateReason, parentId: it.parentId };
	};
	const keyOf = (id: string | null) => (id ? (find(id)?.it.key ?? id) : null);
	const record = (iid: string | undefined, before: Snap | null) => {
		const after = snap(iid);
		const f = find(iid);
		if (!before || !after || !f) return;
		const at = new Date().toISOString();
		const actor = { login: ME.login, avatarUrl: ME.avatarUrl ?? null };
		const out: ItemHistoryEvent[] = [];
		const ev = (kind: ItemHistoryEvent['kind'], from: string | null, to: string | null) => out.push({ kind, at, actor, from, to });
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
