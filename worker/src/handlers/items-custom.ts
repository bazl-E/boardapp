import type { CustomField, SpaceConfig } from '@boardapp/shared';
import { DOCS } from '../gql-docs';
import { invalid, notFound } from '../errors';
import { implement } from '../routes';
import { fetchItem, loadSpace, requireIssue, requireProjectItem, toItem, type GhField } from '../space';
import { customFieldChange, recordFieldChanges } from '../field-history';
import { itemsHint } from '../ctx';

const CUSTOM_TYPES = new Set(['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT', 'ITERATION']);

/** Project fields the space did not create (its own status, priority, sprint, points and due fields are left out). */
export function customFields(cfg: Pick<SpaceConfig, 'fields'>, fields: GhField[]): CustomField[] {
	const ours = new Set(Object.values(cfg.fields));
	return fields
		.filter((f) => f.id && !ours.has(f.id) && CUSTOM_TYPES.has(f.dataType))
		.map((f) => ({
			id: f.id,
			name: f.name,
			dataType: f.dataType as CustomField['dataType'],
			...(f.options ? { options: f.options.map((o) => ({ id: o.id, name: o.name, color: o.color })) } : {}),
			...(f.configuration ? { iterations: f.configuration.iterations.map((i) => ({ id: i.id, title: i.title, startDate: i.startDate })) } : {})
		}));
}

/** The GraphQL `ProjectV2FieldValue` for a custom field write, or an error when the value does not fit the field. */
export function customValue(f: CustomField, value: string | number): Record<string, string | number> {
	switch (f.dataType) {
		case 'TEXT':
			return { text: String(value) };
		case 'NUMBER': {
			const n = typeof value === 'number' ? value : Number(value);
			if (!Number.isFinite(n)) throw invalid(`${f.name} needs a number`);
			return { number: n };
		}
		case 'DATE':
			if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${f.name} needs a date (YYYY-MM-DD)`);
			return { date: value };
		case 'SINGLE_SELECT':
			if (!f.options?.some((o) => o.id === value)) throw invalid(`${f.name} has no such option`);
			return { singleSelectOptionId: String(value) };
		case 'ITERATION':
			if (!f.iterations?.some((o) => o.id === value)) throw invalid(`${f.name} has no such iteration`);
			return { iterationId: String(value) };
	}
}

implement('GET /spaces/:sid/custom-fields', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	return { fields: customFields(s.config, s.project.fields.nodes) };
});

export const START_DATE = 'Start date';

/** Start date: a Project date field named "Start date", created the first time someone sets one. */
implement('PUT /items/:iid/start-date', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	let fid = s.project.fields.nodes.find((f) => f.dataType === 'DATE' && f.name.toLowerCase() === START_DATE.toLowerCase())?.id;
	if (!fid && body.date === null) return fetchItem(s, params.iid);
	if (!fid) {
		const made = await s.github.graphql<{ createProjectV2Field: { projectV2Field: { id: string } } }>(DOCS.CreateField, {
			input: { projectId: s.project.id, dataType: 'DATE', name: START_DATE }
		});
		fid = made.createProjectV2Field.projectV2Field.id;
	}
	const base = { pid: s.project.id, item: pi.id, field: fid };
	const old = toItem(s.config, s.keyRepos, issue, pi).custom?.[fid] ?? null;
	if (body.date === null) await s.github.graphql(DOCS.ClearCustomValue, base);
	else await s.github.graphql(DOCS.SetCustomValue, { ...base, value: { date: body.date } });
	await recordFieldChanges(c.env, s.row.id, params.iid, session, [customFieldChange({ id: fid, name: START_DATE, dataType: 'DATE' }, old, body.date)]);
	itemsHint(c, s.row.id, session, [params.iid]);
	const item = await fetchItem(s, params.iid);
	// A field made just now is not in this request's field list yet; make sure the value shows.
	if (body.date) item.custom = { ...(item.custom ?? {}), [fid]: body.date };
	return item;
});

implement('PUT /items/:iid/custom/:fid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	const f = customFields(s.config, s.project.fields.nodes).find((x) => x.id === params.fid);
	if (!f) throw notFound('No such custom field in this space');
	const base = { pid: s.project.id, item: pi.id, field: f.id };
	const old = toItem(s.config, s.keyRepos, issue, pi).custom?.[f.id] ?? null;
	const cleared = body.value === null || body.value === '';
	if (cleared) await s.github.graphql(DOCS.ClearCustomValue, base);
	else await s.github.graphql(DOCS.SetCustomValue, { ...base, value: customValue(f, body.value!) });
	await recordFieldChanges(c.env, s.row.id, params.iid, session, [customFieldChange(f, old, cleared ? null : body.value)]);
	itemsHint(c, s.row.id, session, [params.iid]);
	return fetchItem(s, params.iid);
});
