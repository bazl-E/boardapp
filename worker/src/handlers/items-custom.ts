import type { CustomField, SpaceConfig } from '@boardapp/shared';
import { KindValueError, parseKindValue, withKind } from '@boardapp/shared/fieldKinds';
import { DOCS } from '../gql-docs';
import { invalid, notFound } from '../errors';
import { implement } from '../routes';
import { fetchItem, loadSpace, requireIssue, requireProjectItem, toItem, type GhField } from '../space';
import { customFieldChange, recordFieldChanges } from '../field-history';
import { itemsHint } from '../ctx';

const CUSTOM_TYPES = new Set(['TEXT', 'NUMBER', 'DATE', 'SINGLE_SELECT', 'ITERATION']);

/** Project fields the space did not create (its own status, priority, sprint, points and due fields are left out). */
export function customFields(cfg: Pick<SpaceConfig, 'fields' | 'fieldKinds'>, fields: GhField[]): CustomField[] {
	const ours = new Set(Object.values(cfg.fields));
	return fields
		.filter((f) => f.id && !ours.has(f.id) && CUSTOM_TYPES.has(f.dataType))
		.map((f) => withKind({
			id: f.id,
			name: f.name,
			dataType: f.dataType as CustomField['dataType'],
			...(f.options ? { options: f.options.map((o) => ({ id: o.id, name: o.name, color: o.color })) } : {}),
			...(f.configuration ? { iterations: f.configuration.iterations.map((i) => ({ id: i.id, title: i.title, startDate: i.startDate })) } : {})
		}, kindHintFor(cfg, f)));
}

/** The config's kind entry for a field, when its stored GitHub type still fits the kind. */
function kindHintFor(cfg: Pick<SpaceConfig, 'fieldKinds'>, f: GhField) {
	const h = cfg.fieldKinds?.[f.id];
	if (!h) return undefined;
	return (h.k === 'formula' ? f.dataType === 'NUMBER' : f.dataType === 'TEXT') ? h : undefined;
}

/** The GraphQL value for a field of our own kind (checked and normalized), or null to clear. */
export function kindValue(f: CustomField, value: string | number | boolean | null): { text: string } | null {
	try {
		const v = parseKindValue(f, value);
		return v === null ? null : { text: v };
	} catch (e) {
		if (e instanceof KindValueError) throw invalid(e.message);
		throw e;
	}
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
	let next: string | number | null;
	if (f.kind) {
		// Typed kinds (paragraph, checkbox, URL, people...) are checked and normalised first (batch F).
		const v = kindValue(f, body.value);
		if (v === null) await s.github.graphql(DOCS.ClearCustomValue, base);
		else await s.github.graphql(DOCS.SetCustomValue, { ...base, value: v });
		next = v === null ? null : v.text;
	} else if (body.value === null || body.value === '') {
		await s.github.graphql(DOCS.ClearCustomValue, base);
		next = null;
	} else {
		await s.github.graphql(DOCS.SetCustomValue, { ...base, value: customValue(f, body.value as string | number) });
		next = body.value as string | number;
	}
	// History for Project fields (batch G): GitHub's timeline does not record these.
	await recordFieldChanges(c.env, s.row.id, params.iid, session, [customFieldChange(f, old, next)]);
	itemsHint(c, s.row.id, session, [params.iid]);
	return fetchItem(s, params.iid);
});
