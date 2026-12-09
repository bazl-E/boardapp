/**
 * Fields screen (space settings): create, rename and delete the GitHub Project's custom fields.
 * Only fields the space did not create can be changed here; status, priority, sprint, points and due stay
 * with their own screens. Single select option edits keep option ids (shared/fieldOptions.ts), so values
 * already set on items survive a rename.
 */
import { buildSelectOptions, FieldOptionsError, type OptionColor } from '@boardapp/shared/fieldOptions';
import { DOCS } from '../gql-docs';
import { HttpError, invalid, notFound } from '../errors';
import { implement } from '../routes';
import { loadSpace, selectOptions, type GhField, type SpaceCtx } from '../space';
import { customFields } from './items-custom';

const COLORS = new Set(['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']);
const color = (c: string | undefined): OptionColor => ((c && COLORS.has(c.toUpperCase()) ? c.toUpperCase() : 'GRAY') as OptionColor);

function customField(s: SpaceCtx, fid: string): GhField {
	const ours = new Set(Object.values(s.config.fields));
	if (ours.has(fid)) throw invalid('This field belongs to the space (status, priority, sprint, points or due); change it on its own screen');
	const f = s.project.fields.nodes.find((x) => x.id === fid);
	if (!f || !customFields(s.config, [f]).length) throw notFound('No such custom field in this Project');
	return f;
}

function assertNameFree(s: SpaceCtx, name: string, except?: string) {
	const clash = s.project.fields.nodes.find((f) => f.id !== except && f.name.toLowerCase() === name.trim().toLowerCase());
	if (clash) throw new HttpError(409, 'conflict', `The Project already has a field named "${clash.name}"`);
}

function toCustom(s: SpaceCtx, f: GhField) {
	return customFields(s.config, [f])[0]!;
}

implement('POST /spaces/:sid/fields', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	assertNameFree(s, body.name);
	const input: Record<string, unknown> = { projectId: s.project.id, dataType: body.dataType, name: body.name.trim() };
	if (body.dataType === 'SINGLE_SELECT') {
		if (!body.options?.length) throw invalid('A single select field needs at least one option');
		try {
			input.singleSelectOptions = buildSelectOptions([], body.options.map((o) => ({ name: o.name, color: color(o.color) })));
		} catch (e) {
			if (e instanceof FieldOptionsError) throw new HttpError(400, e.code, e.message);
			throw e;
		}
	}
	const d = await s.github.graphql<{ createProjectV2Field: { projectV2Field: GhField } }>(DOCS.CreateField, { input });
	return toCustom(s, d.createProjectV2Field.projectV2Field);
});

implement('PATCH /spaces/:sid/fields/:fid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const f = customField(s, params.fid);
	const input: Record<string, unknown> = { fieldId: f.id };
	if (body.name !== undefined && body.name.trim() !== f.name) {
		assertNameFree(s, body.name, f.id);
		input.name = body.name.trim();
	}
	if (body.options) {
		if (f.dataType !== 'SINGLE_SELECT') throw invalid('Only single select fields have options');
		const cur = selectOptions(f);
		const keep = new Set(body.options.map((o) => o.id).filter(Boolean));
		try {
			input.singleSelectOptions = buildSelectOptions(
				cur,
				body.options.map((o) => ({ id: o.id, name: o.name, color: o.color ? color(o.color) : undefined })),
				cur.filter((o) => !keep.has(o.id)).map((o) => o.id)
			);
		} catch (e) {
			if (e instanceof FieldOptionsError) throw new HttpError(400, e.code, e.message);
			throw e;
		}
	}
	if (Object.keys(input).length === 1) return toCustom(s, f);
	const d = await s.github.graphql<{ updateProjectV2Field: { projectV2Field: GhField } }>(DOCS.UpdateField, { input });
	return toCustom(s, d.updateProjectV2Field.projectV2Field);
});

implement('DELETE /spaces/:sid/fields/:fid', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const f = customField(s, params.fid);
	await s.github.graphql(DOCS.DeleteField, { input: { fieldId: f.id } });
	return null;
});
