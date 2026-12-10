// Wave 5 batch G: work log helpers, time columns, the item layout choice, field History rows, and the mock's work
// log routes through the shared contract (responses validated).
import { describe, expect, it } from 'vitest';
import { createApiClient, type CustomField, type Item } from '@boardapp/shared';
import { applyWorklogWrite, checkLogForm, durationText, isTimeField, itemTime, timeFieldIds, todayLocal, worklogKey } from '../src/lib/item/worklog';
import { allColumns, makeComparator } from '../src/lib/list/columns';
import { cellText } from '../src/lib/list/view';
import { itemLayoutKey, loadLayout } from '../src/lib/item/layoutPref';
import { eventRow } from '../src/lib/item/history';
import { qk } from '../src/lib/queries';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installItemMock } from '../src/lib/item/mock';

const TIME: CustomField[] = [
	{ id: 'F_est', name: 'Original estimate', dataType: 'NUMBER' },
	{ id: 'F_spent', name: 'Time spent', dataType: 'NUMBER' },
	{ id: 'F_rem', name: 'Remaining', dataType: 'NUMBER' }
];
const FIELDS: CustomField[] = [{ id: 'F_env', name: 'Environment', dataType: 'TEXT' }, ...TIME];

/** Enough of TanStack's QueryClient for the cache updates (the real one needs Svelte compiled). */
class FakeClient {
	data = new Map<string, unknown>();
	invalidated: unknown[][] = [];
	setQueryData<T>(key: readonly unknown[], fn: T | ((old: T | undefined) => T | undefined)) {
		const k = JSON.stringify(key);
		const v = typeof fn === 'function' ? (fn as (o: T | undefined) => T | undefined)(this.data.get(k) as T | undefined) : fn;
		this.data.set(k, v);
	}
	getQueryData<T>(key: readonly unknown[]) {
		return this.data.get(JSON.stringify(key)) as T | undefined;
	}
	invalidateQueries(o: { queryKey: unknown[] }) {
		this.invalidated.push(o.queryKey);
	}
}

describe('time fields and totals', () => {
	it('finds the time fields by name and reads an item\'s totals in minutes', () => {
		const ids = timeFieldIds(FIELDS);
		expect(ids).toEqual({ estimate: 'F_est', spent: 'F_spent', remaining: 'F_rem' });
		expect(itemTime({ custom: { F_est: 8, F_spent: 2.5 } }, ids)).toEqual({ estimate: 480, spent: 150, remaining: null });
		expect(itemTime({}, {})).toEqual({ estimate: null, spent: null, remaining: null });
		expect(isTimeField(TIME[1]!)).toBe(true);
		expect(isTimeField(FIELDS[0]!)).toBe(false);
		expect(durationText(150)).toBe('2h 30m');
		expect(durationText(null)).toBe('');
	});

	it('checks the Log work form', () => {
		const base = { spent: '2h 30m', started: '2026-12-10', mode: 'auto' as const, remaining: '', note: ' x ' };
		expect(checkLogForm(base)).toEqual({ ok: true, minutes: 150, started: '2026-12-10', remaining: null, note: 'x' });
		expect(checkLogForm({ ...base, spent: 'soon' })).toMatchObject({ ok: false, field: 'spent' });
		expect(checkLogForm({ ...base, started: '' })).toMatchObject({ ok: false, field: 'started' });
		expect(checkLogForm({ ...base, mode: 'set', remaining: '1d' })).toMatchObject({ ok: true, remaining: 480 });
		expect(checkLogForm({ ...base, mode: 'set', remaining: '0' })).toMatchObject({ ok: true, remaining: 0 });
		expect(checkLogForm({ ...base, mode: 'set', remaining: 'later' })).toMatchObject({ ok: false, field: 'remaining' });
		expect(todayLocal(new Date(2026, 0, 5))).toBe('2026-01-05');
	});

	it('puts the new totals on the cached item and list at once', () => {
		const qc = new FakeClient();
		const it1 = { id: 'I_1', custom: { F_env: 'prod', F_spent: 1 } } as unknown as Item;
		qc.setQueryData(qk.items('sp'), [it1, { id: 'I_2' }]);
		qc.setQueryData(qk.item('I_1'), { ...it1, body: '' });
		applyWorklogWrite(qc as never, 'sp', 'I_1', { entry: null, totals: { estimate: 480, spent: 150, remaining: 0 }, recounted: false, created: [] }, timeFieldIds(TIME));
		expect(qc.invalidated).toContainEqual(['worklog', 'I_1']);
		const list = qc.getQueryData<Item[]>(qk.items('sp'))!;
		expect(list[0]!.custom).toEqual({ F_env: 'prod', F_spent: 2.5, F_est: 8, F_rem: 0 });
		expect(list[1]).toEqual({ id: 'I_2' });
		expect(qc.getQueryData<Item>(qk.item('I_1'))!.custom).toEqual({ F_env: 'prod', F_spent: 2.5, F_est: 8, F_rem: 0 });
		expect(worklogKey('I_1')).toEqual(['worklog', 'I_1']);
	});
});

describe('list time columns', () => {
	const space = { statuses: [], priorities: [], sprints: [] };
	const item = (id: string, custom?: Record<string, number>) => ({ id, number: 1, position: Number(id.slice(2)), custom }) as unknown as Item;

	it('offers estimate, spent and remaining as built-in columns, not again as custom field columns', () => {
		const cols = allColumns(FIELDS).map((c) => c.id);
		expect(cols).toEqual(expect.arrayContaining(['estimate', 'spent', 'remaining', 'cf:F_env']));
		expect(cols.filter((c) => c.startsWith('cf:F_'))).toEqual(['cf:F_env']);
	});

	it('shows durations and sorts by minutes, empty last', () => {
		const a = item('I_1', { F_spent: 2.5 });
		const b = item('I_2', { F_spent: 0.5 });
		const c = item('I_3');
		expect(cellText(a, 'spent', space, new Map(), FIELDS)).toBe('2h 30m');
		expect(cellText(c, 'remaining', space, new Map(), FIELDS)).toBe('');
		const asc = [a, c, b].sort(makeComparator({ col: 'spent', dir: 'asc' }, space, new Map(), FIELDS));
		expect(asc.map((x) => x.id)).toEqual(['I_2', 'I_1', 'I_3']);
	});
});

describe('item layout and field history rows', () => {
	it('defaults to the side panel; the key is per person', () => {
		expect(loadLayout(null)).toBe('panel');
		expect(loadLayout('junk')).toBe('panel');
		expect(loadLayout('modal')).toBe('modal');
		expect(itemLayoutKey('ann')).toBe('boardapp:item-layout:ann');
		expect(itemLayoutKey('')).toBe('boardapp:item-layout:anon');
	});

	it('a recorded field change is a History row named after the field', () => {
		expect(eventRow({ kind: 'field', at: 't', actor: null, from: 'Low', to: 'High', field: 'Priority' })).toMatchObject({ field: 'Priority', from: 'Low', to: 'High' });
		expect(eventRow({ kind: 'field', at: 't', actor: null, from: null, to: '1d' }).field).toBe('Field');
	});
});

describe('mock work log routes (contract validated)', () => {
	const sid = 'sp_app';
	const setup = () => {
		const server = new MockServer();
		installItemMock(server);
		return { server, api: createApiClient(createMockFetch(server, { latency: 0 }), { validate: true }) };
	};

	it('logs work, creates the time fields, recounts, edits and deletes; entries stay out of nothing but the comments list', async () => {
		const { api } = setup();
		const before = await api('GET /spaces/:sid/custom-fields', { params: { sid } });
		expect(before.fields.some((f) => f.name === 'Time spent')).toBe(false);
		const est = await api('PUT /items/:iid/estimate', { params: { iid: 'I_7' }, body: { sid, minutes: 480 } });
		expect(est.created).toEqual(['Original estimate', 'Time spent', 'Remaining']);
		const a = await api('POST /items/:iid/worklog', { params: { iid: 'I_7' }, body: { sid, minutes: 90, started: '2026-12-09', note: 'first' } });
		expect(a.totals).toEqual({ estimate: 480, spent: 90, remaining: 390 });
		const b = await api('POST /items/:iid/worklog', { params: { iid: 'I_7' }, body: { sid, minutes: 30, started: '2026-12-10', remaining: 120 } });
		expect(b.totals).toEqual({ estimate: 480, spent: 120, remaining: 120 });
		const state = await api('GET /items/:iid/worklog', { params: { iid: 'I_7' }, query: { sid } });
		expect(state.entries.map((e) => [e.minutes, e.note, e.remaining])).toEqual([
			[90, 'first', null],
			[30, '', 120]
		]);
		expect(state.counted).toEqual({ spent: 120, remaining: 120 });
		const edited = await api('PATCH /items/:iid/worklog/:cid', { params: { iid: 'I_7', cid: a.entry!.id }, body: { sid, minutes: 60, started: '2026-12-09', note: 'first, fixed' } });
		expect(edited.totals.spent).toBe(90);
		const del = await api('DELETE /items/:iid/worklog/:cid', { params: { iid: 'I_7', cid: b.entry!.id }, query: { sid } });
		expect(del.totals).toEqual({ estimate: 480, spent: 60, remaining: 420 });
		const report = await api('GET /spaces/:sid/worklog', { params: { sid } });
		expect(report.entries.map((e) => [e.key, e.minutes])).toEqual([['APP-7', 60]]);
		const items = await api('GET /spaces/:sid/items', { params: { sid }, query: {} });
		expect(items.items.find((x) => x.id === 'I_7')!.custom).toMatchObject({ F_est: 8, F_spent: 1, F_rem: 7 });
		// The estimate change is in History, like the Worker's D1 log.
		const d = await api('GET /items/:iid', { params: { iid: 'I_7' }, query: { sid } });
		expect(d.events?.filter((e) => e.kind === 'field').map((e) => [e.field, e.from, e.to])).toEqual([['Original estimate', null, '1d']]);
	});

	it('readers may not log work', async () => {
		const { server, api } = setup();
		server.st(sid).permission = 'read';
		await expect(api('POST /items/:iid/worklog', { params: { iid: 'I_7' }, body: { sid, minutes: 30, started: '2026-12-10' } })).rejects.toMatchObject({ status: 403 });
		const s = await api('GET /items/:iid/worklog', { params: { iid: 'I_7' }, query: { sid } });
		expect([s.canLog, s.canAdmin]).toEqual([false, false]);
	});

	it('records priority and sprint changes as field History', async () => {
		const { server, api } = setup();
		const sp = server.st(sid);
		const cur = sp.items.find((x) => x.id === 'I_7')!;
		const prio = sp.priorities.find((p) => p.id !== cur.priorityId)!;
		const was = sp.priorities.find((p) => p.id === cur.priorityId)?.name ?? null;
		await api('PATCH /items/:iid/fields', { params: { iid: 'I_7' }, body: { sid, field: 'priority', value: prio.id } });
		await api('POST /batch', { body: { sid, ops: [{ op: 'field', itemId: 'I_7', write: { field: 'points', value: 13 } }] } });
		const d = await api('GET /items/:iid', { params: { iid: 'I_7' }, query: { sid } });
		const rows = d.events!.filter((e) => e.kind === 'field').map((e) => [e.field, e.from, e.to]);
		expect(rows).toContainEqual(['Priority', was, prio.name]);
		expect(rows.some(([f, , to]) => f === 'Story points' && to === '13')).toBe(true);
	});
});
