import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { seedConfig } from '../src/lib/mock/seed';
import { installSpaceMock } from '../src/lib/settings/mock';
import { boardTabLabel, visibleTabs } from '../src/lib/settings/tabs';

function setup() {
	const server = new MockServer();
	installSpaceMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}
const sid = 'sp_app';

describe('space tabs', () => {
	it('shows every tab by default, in the standard order', () => {
		expect(visibleTabs(seedConfig())).toEqual(['summary', 'backlog', 'board', 'list', 'releases', 'components']);
	});
	it('feature toggles and the hide list remove tabs; the board never hides', () => {
		const cfg = { ...seedConfig(), features: { releases: false }, tabs: { order: [], hidden: ['components', 'board', 'summary'] } };
		expect(visibleTabs(cfg)).toEqual(['backlog', 'board', 'list']);
	});
	it('applies the saved order and appends tabs it does not name', () => {
		const cfg = { ...seedConfig(), tabs: { order: ['list', 'board'], hidden: [] } };
		expect(visibleTabs(cfg)).toEqual(['summary', 'list', 'board', 'backlog', 'releases', 'components']);
		expect(visibleTabs({ ...cfg, tabs: { order: ['list', 'summary', 'board'], hidden: [] } })).toEqual(['list', 'summary', 'board', 'backlog', 'releases', 'components']);
	});
	it('calls the scrum board "Active sprint" only while sprints are on', () => {
		const cfg = seedConfig();
		expect(boardTabLabel(cfg)).toBe(cfg.boards[0]!.type === 'kanban' ? 'Board' : 'Active sprint');
		expect(boardTabLabel({ ...cfg, features: { sprints: false } })).toBe('Board');
	});
});

describe('space settings on the mock', () => {
	it('a key change renames item keys and the space', async () => {
		const { api, server } = setup();
		const { config } = await api('GET /spaces/:sid', { params: { sid } });
		await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: config.rev, patch: { key: 'WEB', name: 'Web app' } } });
		const s = server.st(sid);
		expect(s.space.key).toBe('WEB');
		expect(s.space.name).toBe('Web app');
		expect(s.items.every((i) => i.key.startsWith('WEB-'))).toBe(true);
	});
	it('removing a space drops it from the list', async () => {
		const { api } = setup();
		await api('DELETE /spaces/:sid', { params: { sid } });
		const { spaces } = await api('GET /spaces');
		expect(spaces.some((s) => s.id === sid)).toBe(false);
	});
	it('creates, renames (keeping option ids) and deletes custom fields', async () => {
		const { api } = setup();
		const f = await api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'Risk', dataType: 'SINGLE_SELECT', options: [{ name: 'Low' }, { name: 'High' }] } });
		expect(f.options!.map((o) => o.name)).toEqual(['Low', 'High']);
		await expect(api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'risk', dataType: 'TEXT' } })).rejects.toMatchObject({ status: 409 });
		const low = f.options![0]!.id;
		// Dropping High without naming it in deletes is a conflict (it may be new on GitHub); named, it goes.
		await expect(api('PATCH /spaces/:sid/fields/:fid', { params: { sid, fid: f.id }, body: { options: [{ id: low, name: 'Minor' }] } })).rejects.toMatchObject({ status: 409 });
		const g = await api('PATCH /spaces/:sid/fields/:fid', { params: { sid, fid: f.id }, body: { name: 'Danger', options: [{ id: low, name: 'Minor' }], deletes: [f.options![1]!.id] } });
		expect(g).toMatchObject({ name: 'Danger', options: [{ id: low, name: 'Minor' }] });
		await api('DELETE /spaces/:sid/fields/:fid', { params: { sid, fid: f.id } });
		const { fields } = await api('GET /spaces/:sid/custom-fields', { params: { sid } });
		expect(fields.some((x) => x.id === f.id)).toBe(false);
	});
	it('custom label work types from the config show in the work type list', async () => {
		const { api } = setup();
		const { config } = await api('GET /spaces/:sid', { params: { sid } });
		await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: config.rev, patch: { workTypes: { ...config.workTypes, levels: { ...config.workTypes.levels, Spike: 0 } } } } });
		const { workTypes } = await api('GET /spaces/:sid/work-types', { params: { sid } });
		expect(workTypes.find((t) => t.name === 'Spike')).toMatchObject({ level: 0, source: 'label' });
	});
	it('the mock refuses a move the restricted workflow does not allow', async () => {
		const { api, server } = setup();
		const s = server.st(sid);
		s.config.workflow = { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: [] };
		const it = s.items.find((i) => i.statusId === 'st_todo')!;
		await expect(api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'status', value: 'st_done' } })).rejects.toMatchObject({ status: 409 });
		await api('PATCH /items/:iid/fields', { params: { iid: it.id }, body: { sid, field: 'status', value: 'st_prog' } });
		expect(s.items.find((i) => i.id === it.id)!.statusId).toBe('st_prog');
	});
});
