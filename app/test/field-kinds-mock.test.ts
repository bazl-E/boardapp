// The mock answers batch F routes like the Worker: field kinds, value checks, Required on create and on done moves.
import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installItemMock } from '../src/lib/item/mock';
import { installSpaceMock } from '../src/lib/settings/mock';

const sid = 'sp_app';
function setup() {
	const server = new MockServer();
	installItemMock(server);
	installSpaceMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}
const fail = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		return e as { code?: string; message: string; details?: unknown };
	}
	throw new Error('expected a failure');
};

describe('field kinds on the mock', () => {
	it('creates kinds, lists them and checks values', async () => {
		const { api, server } = setup();
		const area = await api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'Area', dataType: 'TEXT', kind: 'cascade', tree: { Web: ['Chrome'] } } });
		expect(area).toMatchObject({ dataType: 'TEXT', kind: 'cascade', tree: { Web: ['Chrome'] } });
		const total = await api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'Total', dataType: 'TEXT', kind: 'formula', formula: '{story points} + 1' } });
		expect(total).toMatchObject({ dataType: 'NUMBER', kind: 'formula', formula: '{Story points} + 1' });
		const { fields } = await api('GET /spaces/:sid/custom-fields', { params: { sid } });
		expect(fields.find((f) => f.id === area.id)?.kind).toBe('cascade');

		const out = await api('PUT /items/:iid/custom/:fid', { params: { iid: 'I_4', fid: area.id }, body: { sid, value: 'web > chrome' } });
		expect(out.custom?.[area.id]).toBe('Web > Chrome');
		expect((await fail(api('PUT /items/:iid/custom/:fid', { params: { iid: 'I_4', fid: area.id }, body: { sid, value: 'Web > Edge' } }))).message).toBe('"Edge" is not an option under "Web"');
		expect((await fail(api('PUT /items/:iid/custom/:fid', { params: { iid: 'I_4', fid: total.id }, body: { sid, value: '3' } }))).message).toMatch(/computed/);

		await api('PATCH /spaces/:sid/fields/:fid', { params: { sid, fid: area.id }, body: { tree: { Mobile: ['iOS'] } } });
		expect(server.st(sid).config.fieldKinds?.[area.id]).toEqual({ k: 'cascade', o: { Mobile: ['iOS'] } });
		await api('DELETE /spaces/:sid/fields/:fid', { params: { sid, fid: area.id } });
		expect(server.st(sid).config.fieldKinds?.[area.id]).toBeUndefined();
	});

	it('refuses a bad formula and non-admins', async () => {
		const { api, server } = setup();
		expect((await fail(api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'X', dataType: 'TEXT', kind: 'formula', formula: '{Environment} * 2' } }))).message).toBe(
			'No number field named "Environment"'
		);
		server.st(sid).permission = 'write';
		expect((await fail(api('POST /spaces/:sid/fields', { params: { sid }, body: { name: 'Y', dataType: 'TEXT', kind: 'url' } }))).code).toBe('forbidden');
	});
});

describe('required layout fields on the mock', () => {
	it('refuses creates and done moves while required fields are empty', async () => {
		const { api, server } = setup();
		const s = server.st(sid);
		s.config = { ...s.config, fieldLayouts: { Bug: { order: [], hidden: [], required: ['assignee', 'due'] } } };
		const body = { repo: s.repos[0]!.id, type: 'Bug', title: 'Crash', body: '', fields: [], clientRequestId: crypto.randomUUID() };
		const e = await fail(api('POST /spaces/:sid/items', { params: { sid }, body }));
		expect(e.code).toBe('required_fields');
		expect(e.message).toBe('Assignee and Due date are required for Bug items.');
		const made = await api('POST /spaces/:sid/items', { params: { sid }, body: { ...body, assignees: ['riya-k'], fields: [{ field: 'due', value: '2026-12-20' }], clientRequestId: crypto.randomUUID() } });
		expect(made.type).toBe('Bug');

		// APP-19 is a Bug with no assignee and no due date.
		const moveTo = (value: string) => api('PATCH /items/:iid/fields', { params: { iid: 'I_19' }, body: { sid, field: 'status', value } });
		expect((await fail(moveTo('st_done'))).code).toBe('required_fields');
		await expect(moveTo('st_prog')).resolves.toMatchObject({ statusId: 'st_prog' });
	});
});
