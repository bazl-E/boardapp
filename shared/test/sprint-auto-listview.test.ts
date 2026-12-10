import { describe, expect, it } from 'vitest';
import { decodeConfig, defaultConfig, encodeConfig } from '../src/config';
import { ListView, SpaceConfig, type Sprint } from '../src/domain';
import { commitment, dueSprintAction, sprintLastDay } from '../src/sprintAuto';
import { routes as api } from '../src/api';

const sp = (o: Partial<Sprint>): Sprint => ({ id: 'a', title: 'A', startDate: '2026-12-01', duration: 14, state: 'future', goal: null, completedAt: null, ...o });
const NOW = Date.parse('2026-12-10T12:00:00Z');

describe('dueSprintAction', () => {
	it('starts a future sprint whose start time passed, only with auto on', () => {
		expect(dueSprintAction([sp({ auto: true, startAt: '2026-12-10T09:00:00Z' })], NOW)).toMatchObject({ kind: 'start', sprint: { id: 'a' } });
		expect(dueSprintAction([sp({ startAt: '2026-12-10T09:00:00Z' })], NOW)).toBeNull();
		expect(dueSprintAction([sp({ auto: true, startAt: '2026-12-10T13:00:00Z' })], NOW)).toBeNull();
		expect(dueSprintAction([sp({ auto: true })], NOW)).toBeNull();
	});
	it('completes first, and does not start another while one is active (unless parallel)', () => {
		const active = sp({ id: 'b', state: 'active', auto: true, endAt: '2026-12-10T11:00:00Z' });
		const next = sp({ id: 'c', auto: true, startAt: '2026-12-10T11:00:00Z' });
		expect(dueSprintAction([next, active], NOW)).toMatchObject({ kind: 'complete', sprint: { id: 'b' } });
		const running = { ...active, endAt: '2026-12-11T11:00:00Z' };
		expect(dueSprintAction([next, running], NOW)).toBeNull();
		expect(dueSprintAction([next, running], NOW, true)).toMatchObject({ kind: 'start', sprint: { id: 'c' } });
	});
	it('picks the earliest due sprint', () => {
		const x = sp({ id: 'x', auto: true, startAt: '2026-12-10T10:00:00Z' });
		const y = sp({ id: 'y', auto: true, startAt: '2026-12-09T10:00:00Z' });
		expect(dueSprintAction([x, y], NOW)?.sprint.id).toBe('y');
	});
});

describe('sprint helpers', () => {
	it('last day and commitment', () => {
		expect(sprintLastDay({ startDate: '2026-12-01', duration: 14 })).toBe('2026-12-14');
		expect(commitment([{ sprintId: 's', points: 3 }, { sprintId: 's', points: null }, { sprintId: 't', points: 8 }], 's')).toEqual({ points: 3, count: 2 });
	});
});

describe('list view in the space config', () => {
	const view: ListView = {
		columns: ['key', 'title', 'status', 'cf:PVTF_1'],
		widths: { title: 320 },
		sort: '-updated',
		group: 'status',
		hideDone: true,
		nest: false,
		rules: [{ id: 'r1', field: 'priority', op: 'is', value: 'Highest', color: 'red', target: 'row' }]
	};
	it('round-trips through the README block', () => {
		const cfg = { ...defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' }), listView: view };
		expect(decodeConfig(encodeConfig('', cfg)).listView).toEqual(view);
	});
	it('limits sizes', () => {
		expect(ListView.safeParse({ ...view, widths: { title: 5 } }).success).toBe(false);
		expect(ListView.safeParse({ ...view, rules: Array.from({ length: 21 }, (_, i) => ({ ...view.rules![0]!, id: `r${i}` })) }).success).toBe(false);
		expect(ListView.safeParse({ ...view, rules: [{ ...view.rules![0]!, color: '#ff0000' }] }).success).toBe(false);
	});
	it('sprint meta keeps the automatic flags and commitment', () => {
		const cfg = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
		cfg.sprints.s1 = { state: 'active', goal: null, completedAt: null, auto: true, startAt: '2026-12-10T09:00:00Z', endAt: '2026-12-24T17:00:00Z', committed: { points: 13, count: 4 } };
		expect(SpaceConfig.parse(cfg).sprints.s1).toEqual(cfg.sprints.s1);
	});
	it('the contract takes the new fields', () => {
		expect(api['POST /batch'].body!.parse({ sid: 's', ops: [{ op: 'rank', itemId: 'i', afterItemId: null }], notify: false }).notify).toBe(false);
		expect(api['PATCH /spaces/:sid/sprints/:spid'].body!.parse({ auto: true, startAt: '2026-12-10T09:00:00Z', endAt: null })).toMatchObject({ auto: true, endAt: null });
	});
});
