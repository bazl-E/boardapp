// Mock history for the Reports tab: a believable timeline for every mock item, built from its current state.
// Items are spread over the last 60 days, walk the status order up to where they are now, finish sprint 0
// work inside sprint 0, and every fourth finished item is reopened once.
import type { ItemHistory, ReportEvent } from '@boardapp/shared/reports/history';
import type { Dashboard } from '@boardapp/shared';
import { MAX_PRIVATE_DASHBOARDS } from '@boardapp/shared/reports/dashboards';
import { MockError, type MockServer } from '../mock/mockServer';

const DAY = 86_400_000;
const PAGE = 10;

type R = Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: unknown }) => unknown>;

export function mockHistory(server: MockServer, sid: string, now = Date.now()): ItemHistory[] {
	const s = server.st(sid);
	const order = s.statuses;
	const nameOf = (id: string | null) => order.find((o) => o.id === id)?.name ?? null;
	const sprint0 = s.sprints.find((sp) => sp.state === 'closed');
	return s.items.map((it, i) => {
		const n = it.number || i + 1;
		const created = now - (60 - ((n * 13) % 45)) * DAY + (n % 7) * 3600_000;
		const events: ReportEvent[] = [];
		for (const a of it.assignees) events.push({ t: 'assigned', at: new Date(created + DAY / 2).toISOString(), login: a.login });
		const target = Math.max(0, order.findIndex((o) => o.id === it.statusId));
		const done = order[target]?.category === 'done';
		let end = done ? now - ((n % 5) + 1) * DAY : now - ((n % 3) + 0.5) * DAY;
		if (done && sprint0 && it.sprintId === sprint0.id) end = Date.parse(`${sprint0.startDate}T00:00:00Z`) + (sprint0.duration - 3) * DAY;
		end = Math.max(end, created + DAY);
		let path = order.slice(0, target + 1).map((o) => o.id);
		// Short cuts: odd items skip review and testing on their way.
		if (n % 2 === 1 && path.length > 3) path = [path[0]!, path[1]!, path[path.length - 1]!];
		const steps = path.length - 1;
		const reopen = done && n % 4 === 0 && steps >= 2;
		const total = steps + (reopen ? 2 : 0);
		let k = 0;
		const when = () => new Date(created + DAY + ((end - created - DAY) * ++k) / Math.max(total, 1)).toISOString();
		for (let j = 1; j < path.length; j++) {
			const at = when();
			events.push({ t: 'status', at, from: nameOf(path[j - 1]!), to: nameOf(path[j]!) });
			if (j === path.length - 1 && done) events.push({ t: 'closed', at });
		}
		if (reopen) {
			const back = path[path.length - 2]!;
			const at1 = when();
			events.push({ t: 'reopened', at: at1 }, { t: 'status', at: at1, from: nameOf(it.statusId), to: nameOf(back) });
			const at2 = when();
			events.push({ t: 'status', at: at2, from: nameOf(back), to: nameOf(it.statusId) }, { t: 'closed', at: at2 });
		}
		events.sort((a, b) => a.at.localeCompare(b.at));
		const closed = [...events].reverse().find((e) => e.t === 'closed');
		return { id: it.id, createdAt: new Date(created).toISOString(), closedAt: done ? (closed?.at ?? null) : null, events, truncated: false };
	});
}

/** `GET /spaces/:sid/reports/history` on the mock: 10 items per page so the progress bar moves. */
export function installReportsMock(server: MockServer): void {
	const r = server.routes as unknown as R;
	r['GET /spaces/:sid/reports/history'] = ({ params, query }) => {
		const all = mockHistory(server, params.sid!);
		if (query.ids) {
			const want = new Set(query.ids.split(',').filter(Boolean));
			if (want.size > 50) throw new MockError(400, 'invalid', 'At most 50 ids per request');
			return { items: all.filter((h) => want.has(h.id)), cursor: null, calls: 1 };
		}
		const from = Number(query.cursor ?? 0) || 0;
		const next = from + PAGE;
		return { items: all.slice(from, next), cursor: next < all.length ? String(next) : null, calls: Math.ceil(PAGE / 50) + 1 };
	};
	installDashboardsMock(server);
}

/** Private dashboards on the mock, kept in sessionStorage like the rest of the mock state. */
const DASH_KEY = 'boardapp-mock-dashboards';
function loadDash(): Record<string, Dashboard[]> {
	try {
		return JSON.parse(sessionStorage.getItem(DASH_KEY) ?? '{}') as Record<string, Dashboard[]>;
	} catch {
		return {};
	}
}
function saveDash(all: Record<string, Dashboard[]>): void {
	try {
		sessionStorage.setItem(DASH_KEY, JSON.stringify(all));
	} catch {
		/* storage blocked: kept for this page only */
	}
}

export function installDashboardsMock(server: MockServer): void {
	const r = server.routes as unknown as R;
	let mem: Record<string, Dashboard[]> | null = null;
	const all = () => (mem ??= loadDash());
	r['GET /spaces/:sid/dashboards'] = ({ params }) => ({ dashboards: structuredClone(all()[params.sid!] ?? []) });
	r['PUT /spaces/:sid/dashboards/:did'] = ({ params, body }) => {
		server.st(params.sid!);
		const d = body as Dashboard;
		if (d.id !== params.did) throw new MockError(400, 'invalid', 'The dashboard id does not match the path');
		const list = all()[params.sid!] ?? [];
		const i = list.findIndex((x) => x.id === d.id);
		if (i < 0 && list.length >= MAX_PRIVATE_DASHBOARDS) throw new MockError(400, 'too_many', `You can keep up to ${MAX_PRIVATE_DASHBOARDS} private dashboards in a space`);
		const next = i < 0 ? [...list, structuredClone(d)] : list.map((x) => (x.id === d.id ? structuredClone(d) : x));
		all()[params.sid!] = next;
		saveDash(all());
		return structuredClone(d);
	};
	r['DELETE /spaces/:sid/dashboards/:did'] = ({ params }) => {
		all()[params.sid!] = (all()[params.sid!] ?? []).filter((x) => x.id !== params.did);
		saveDash(all());
		return null;
	};
}
