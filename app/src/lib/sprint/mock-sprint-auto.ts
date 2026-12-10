import type { Sprint } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Mock side of wave 5 batch D: sprint start and end times with "start and complete automatically" (refused
 * without an automation account, like the Worker), the commitment snapshot taken when a sprint starts, and the
 * bulk change `notify` flag (accepted and ignored: the mock sends no notices). The fields live on the mock's
 * sprint objects and are copied into the config's sprint meta whenever the mock rewrites it.
 */
export function installSprintAutoMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	const KEEP = ['auto', 'startAt', 'endAt', 'committed'] as const;
	const sync = server.syncSprintConfig.bind(server);
	server.syncSprintConfig = (s) => {
		sync(s);
		for (const sp of s.sprints) {
			const meta = s.config.sprints[sp.id] as Record<string, unknown> | undefined;
			if (!meta) continue;
			for (const k of KEEP) if (sp[k] != null && sp[k] !== false) meta[k] = structuredClone(sp[k]);
		}
	};
	const needsActor = (s: ReturnType<MockServer['st']>, body: { auto?: boolean }) => {
		if (body.auto && !s.config.automation.actor)
			throw new MockError(409, 'conflict', 'Automatic start and complete needs an automation account: a space admin turns on "Run automation from GitHub events as me" on the Automation screen');
	};
	const times = (sp: Sprint, body: { auto?: boolean; startAt?: string | null; endAt?: string | null }) => {
		if (body.auto !== undefined) sp.auto = body.auto || undefined;
		if (body.startAt !== undefined) sp.startAt = body.startAt ?? undefined;
		if (body.endAt !== undefined) sp.endAt = body.endAt ?? undefined;
	};

	const patch = r['PATCH /spaces/:sid/sprints/:spid']!;
	r['PATCH /spaces/:sid/sprints/:spid'] = (i) => {
		const s = server.st(i.params.sid!);
		needsActor(s, i.body);
		const sp = s.sprints.find((x) => x.id === i.params.spid);
		if (sp) times(sp, i.body);
		return patch(i);
	};
	const start = r['POST /spaces/:sid/sprints/:spid/start']!;
	r['POST /spaces/:sid/sprints/:spid/start'] = (i) => {
		const s = server.st(i.params.sid!);
		needsActor(s, i.body);
		const sp = s.sprints.find((x) => x.id === i.params.spid);
		const inSprint = s.items.filter((x) => x.sprintId === i.params.spid && !(x as { archived?: boolean }).archived);
		const committed = { points: inSprint.reduce((n, x) => n + (x.points ?? 0), 0), count: inSprint.length };
		const out = start(i) as Sprint;
		if (!sp) return out;
		times(sp, i.body);
		sp.committed = committed;
		server.syncSprintConfig(s);
		return structuredClone(sp);
	};
	const batch = r['POST /batch']!;
	r['POST /batch'] = (i) => {
		const body = { ...(i.body ?? {}) };
		delete body.notify;
		return batch({ ...i, body });
	};
}
