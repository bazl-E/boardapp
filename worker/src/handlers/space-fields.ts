/**
 * Fields screen (space settings): create, rename and delete the GitHub Project's custom fields.
 * Only fields the space did not create can be changed here; status, priority, sprint, points and due stay
 * with their own screens. Single select option edits keep option ids (shared/fieldOptions.ts), so values
 * already set on items survive a rename.
 */
import { buildSelectOptions, FieldOptionsError, type OptionColor } from '@boardapp/shared/fieldOptions';
import { checkFormula, checkTree, FormulaError, kindHint, kindStorage, KindValueError } from '@boardapp/shared/fieldKinds';
import type { CustomKind, CustomKindHint } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { DOCS } from '../gql-docs';
import { conflict, forbidden, HttpError, invalid, notFound } from '../errors';
import { implement } from '../routes';
import { loadSpace, permissionOf, selectOptions, type GhField, type SpaceCtx } from '../space';
import { customFields } from './items-custom';
import { updateConfig } from './spaces';

/* ---------- field kinds of our own (paragraph, checkbox, URL, people, labels, formula, dependent dropdown, time stamp) ---------- */

type KindSettings = { formula?: string; tree?: Record<string, string[]>; choices?: string[] };

/** Checks a kind's settings against the space's fields; returns the config entry. Throws 400. */
export function kindEntry(s: SpaceCtx, kind: CustomKind, name: string, set: KindSettings, selfId?: string): CustomKindHint {
	try {
		if (kind === 'formula') {
			if (!set.formula?.trim()) throw new FormulaError('A formula field needs a formula');
			const numeric = customFields(s.config, s.project.fields.nodes)
				.filter((f) => f.id !== selfId && f.dataType === 'NUMBER' && f.kind !== 'formula')
				.map((f) => f.name);
			return kindHint(kind, { formula: checkFormula(set.formula, numeric, name) });
		}
		if (kind === 'cascade') return kindHint(kind, { tree: checkTree(set.tree) });
		if (kind === 'labels') return kindHint(kind, { choices: [...new Map((set.choices ?? []).map((c) => [c.trim().toLowerCase(), c.trim()])).values()].filter(Boolean) });
		return kindHint(kind, {});
	} catch (e) {
		if (e instanceof FormulaError || e instanceof KindValueError) throw invalid(e.message);
		throw e;
	}
}

function assertKindAdmin(s: SpaceCtx) {
	if (permissionOf(s.project, s.session) !== 'admin') throw forbidden('Only space admins can change field kinds');
}

/** Writes (or with null removes) a field's kind entry in the space config. */
async function setKind(c: Context<AppEnv>, s: SpaceCtx, fid: string, entry: CustomKindHint | null) {
	await updateConfig(c, s, (cfg) => {
		const next = { ...(cfg.fieldKinds ?? {}) };
		if (entry) next[fid] = entry;
		else delete next[fid];
		return { ...cfg, fieldKinds: Object.keys(next).length ? next : undefined };
	});
}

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
	let entry: CustomKindHint | null = null;
	if (body.kind) {
		assertKindAdmin(s);
		entry = kindEntry(s, body.kind, body.name.trim(), body);
		body.dataType = kindStorage(body.kind);
	}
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
	const made = d.createProjectV2Field.projectV2Field;
	if (entry) await setKind(c, s, made.id, entry);
	return toCustom(s, made);
});

implement('PATCH /spaces/:sid/fields/:fid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const f = customField(s, params.fid);
	const kind = toCustom(s, f).kind;
	if (kind && (body.formula !== undefined || body.tree !== undefined || body.choices !== undefined)) {
		assertKindAdmin(s);
		const cur = toCustom(s, f);
		const entry = kindEntry(s, kind, body.name?.trim() || f.name, { formula: body.formula ?? cur.formula, tree: body.tree ?? cur.tree, choices: body.choices ?? cur.choices }, f.id);
		await setKind(c, s, f.id, entry);
	}
	const input: Record<string, unknown> = { fieldId: f.id };
	if (body.name !== undefined && body.name.trim() !== f.name) {
		assertNameFree(s, body.name, f.id);
		input.name = body.name.trim();
	}
	if (body.options) {
		if (f.dataType !== 'SINGLE_SELECT') throw invalid('Only single select fields have options');
		const cur = selectOptions(f);
		const keep = new Set(body.options.map((o) => o.id).filter(Boolean));
		// GitHub replaces the whole option list and clears the value of every item on a removed option. Only the
		// options the request names in `deletes` go; one it does not mention at all is a conflict (like priorities, REV-08).
		const named = new Set(body.deletes);
		const unknown = cur.filter((o) => !keep.has(o.id) && !named.has(o.id));
		if (unknown.length)
			throw conflict(`Options changed on GitHub since you opened this page (${unknown.map((o) => o.name).join(', ')}); reload and try again`, { options: cur });
		try {
			input.singleSelectOptions = buildSelectOptions(
				cur,
				body.options.map((o) => ({ id: o.id, name: o.name, color: o.color ? color(o.color) : undefined })),
				cur.filter((o) => named.has(o.id) && !keep.has(o.id)).map((o) => o.id)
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
	// The kind entry goes too; best effort, since the field itself is gone and an orphan entry is ignored.
	if (s.config.fieldKinds?.[f.id]) await setKind(c, s, f.id, null).catch(() => undefined);
	return null;
});
