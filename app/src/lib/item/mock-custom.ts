import type { CustomField } from '@boardapp/shared';
import { componentAssignee } from '@boardapp/shared/componentLead';
import { MockError, type MockServer } from '../mock/mockServer';

/**
 * Custom fields in mock mode: every space has two GitHub Project fields it did not create ("Environment", a text
 * field, and "Team", a single select). Values live on the mock item's `custom` map, keyed by field id.
 */
export const MOCK_CUSTOM_FIELDS: CustomField[] = [
	{ id: 'F_env', name: 'Environment', dataType: 'TEXT' },
	{
		id: 'F_team',
		name: 'Team',
		dataType: 'SINGLE_SELECT',
		options: [
			{ id: 'o_web', name: 'Web', color: 'BLUE' },
			{ id: 'o_mobile', name: 'Mobile', color: 'GREEN' }
		]
	}
];

/** The Start date field, present once someone set a start date in the space (`startDateField` on the space state). */
export const START_FIELD: CustomField = { id: 'F_start', name: 'Start date', dataType: 'DATE' };

export function installCustomFieldMock(server: MockServer, base: (sid: string) => CustomField[]): void {
	const r = server.routes as Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;
	const fieldsOf = (sid: string) => [...base(sid), ...((server.st(sid) as { startDateField?: boolean }).startDateField ? [START_FIELD] : [])];
	r['GET /spaces/:sid/custom-fields'] = ({ params }) => {
		server.st(params.sid!);
		return { fields: structuredClone(fieldsOf(params.sid!)) };
	};
	r['PUT /items/:iid/start-date'] = ({ params, body }) => {
		const { s, it } = server.findItem(params.iid!);
		server.write(s);
		const next = { ...(it.custom ?? {}) };
		if (body.date) {
			(s as { startDateField?: boolean }).startDateField = true;
			next[START_FIELD.id] = body.date;
		} else delete next[START_FIELD.id];
		it.custom = Object.keys(next).length ? next : undefined;
		server.touch(s, it);
		return server.toItem(s, it);
	};
	// A new item without an assignee goes to its component's lead (as the Worker's create handler does).
	const create = r['POST /spaces/:sid/items']!;
	r['POST /spaces/:sid/items'] = (i) => {
		if (!i.body.assignees?.length) {
			const lead = componentAssignee(server.st(i.params.sid!).config.components, i.body.labels);
			if (lead) i.body = { ...i.body, assignees: [lead] };
		}
		return create(i);
	};
	r['PUT /items/:iid/custom/:fid'] = ({ params, body }) => {
		const { s, it } = server.findItem(params.iid!);
		server.write(s);
		const f = fieldsOf(s.space.id).find((x) => x.id === params.fid);
		if (!f) throw new MockError(404, 'not_found', 'No such custom field in this space');
		const v = body.value as string | number | null;
		const next = { ...(it.custom ?? {}) };
		if (v === null || v === '') delete next[f.id];
		else if (f.dataType === 'NUMBER') {
			const n = Number(v);
			if (!Number.isFinite(n)) throw new MockError(400, 'invalid', `${f.name} needs a number`);
			next[f.id] = n;
		} else if (f.dataType === 'SINGLE_SELECT' && !f.options?.some((o) => o.id === v)) throw new MockError(400, 'invalid', `${f.name} has no such option`);
		else next[f.id] = String(v);
		it.custom = Object.keys(next).length ? next : undefined;
		server.touch(s, it);
		return server.toItem(s, it);
	};
}
