// Mock side of batch F: custom field kinds (config `fieldKinds`) and Required layout fields on create, with the
// same checks and errors as worker/src/handlers/space-fields.ts, items-custom.ts and items.ts.
import type { CustomField, CustomKindHint, SpaceConfig } from '@boardapp/shared';
import { checkFormula, checkTree, FormulaError, kindHint, kindStorage, KindValueError, parseKindValue, withKind } from '@boardapp/shared/fieldKinds';
import { missingRequiredFields, requiredMessage } from '@boardapp/shared/fieldRules';
import { MockError, type MockServer } from '../mock/mockServer';

type Handler = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

export function installFieldKindsMock(server: MockServer): void {
	const r = server.routes as Record<string, Handler>;
	const cfgOf = (sid: string) => server.st(sid).config;
	const setKind = (sid: string, fid: string, entry: CustomKindHint | null) => {
		const s = server.st(sid);
		const next = { ...(s.config.fieldKinds ?? {}) };
		if (entry) next[fid] = entry;
		else delete next[fid];
		s.config = { ...s.config, fieldKinds: Object.keys(next).length ? next : undefined, rev: s.config.rev + 1 } as SpaceConfig;
	};
	const listFields = r['GET /spaces/:sid/custom-fields']!;
	/** The space's fields with their kind settings merged in. */
	const fields = (sid: string) => {
		const kinds = cfgOf(sid).fieldKinds ?? {};
		return (listFields({ params: { sid }, query: {}, body: undefined }) as { fields: CustomField[] }).fields.map((f) => withKind(f, kinds[f.id]));
	};
	const admin = (sid: string) => {
		if (server.st(sid).permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change field kinds');
	};
	const entryFor = (sid: string, kind: CustomField['kind'] & string, name: string, set: { formula?: string; tree?: Record<string, string[]>; choices?: string[] }, selfId?: string) => {
		try {
			if (kind === 'formula') {
				if (!set.formula?.trim()) throw new FormulaError('A formula field needs a formula');
				const numeric = fields(sid)
					.filter((f) => f.id !== selfId && f.dataType === 'NUMBER' && f.kind !== 'formula')
					.map((f) => f.name);
				return kindHint(kind, { formula: checkFormula(set.formula, numeric, name) });
			}
			if (kind === 'cascade') return kindHint(kind, { tree: checkTree(set.tree) });
			if (kind === 'labels') return kindHint(kind, { choices: [...new Map((set.choices ?? []).map((c) => [c.trim().toLowerCase(), c.trim()])).values()].filter(Boolean) });
			return kindHint(kind, {});
		} catch (e) {
			if (e instanceof FormulaError || e instanceof KindValueError) throw new MockError(400, 'invalid', e.message);
			throw e;
		}
	};

	r['GET /spaces/:sid/custom-fields'] = (i) => ({ fields: fields(i.params.sid!) });

	const create = r['POST /spaces/:sid/fields']!;
	r['POST /spaces/:sid/fields'] = (i) => {
		if (!i.body.kind) return create(i);
		const sid = i.params.sid!;
		admin(sid);
		const entry = entryFor(sid, i.body.kind, i.body.name.trim(), i.body);
		const made = create({ ...i, body: { ...i.body, dataType: kindStorage(i.body.kind) } }) as CustomField;
		setKind(sid, made.id, entry);
		return withKind(made, entry);
	};

	const patch = r['PATCH /spaces/:sid/fields/:fid']!;
	r['PATCH /spaces/:sid/fields/:fid'] = (i) => {
		const sid = i.params.sid!;
		const cur = fields(sid).find((f) => f.id === i.params.fid);
		let entry = cfgOf(sid).fieldKinds?.[i.params.fid!];
		if (cur?.kind && (i.body.formula !== undefined || i.body.tree !== undefined || i.body.choices !== undefined)) {
			admin(sid);
			entry = entryFor(sid, cur.kind, i.body.name?.trim() || cur.name, { formula: i.body.formula ?? cur.formula, tree: i.body.tree ?? cur.tree, choices: i.body.choices ?? cur.choices }, cur.id);
			setKind(sid, cur.id, entry);
		}
		return withKind(patch(i) as CustomField, entry);
	};

	const remove = r['DELETE /spaces/:sid/fields/:fid']!;
	r['DELETE /spaces/:sid/fields/:fid'] = (i) => {
		const out = remove(i);
		if (cfgOf(i.params.sid!).fieldKinds?.[i.params.fid!]) setKind(i.params.sid!, i.params.fid!, null);
		return out;
	};

	const put = r['PUT /items/:iid/custom/:fid']!;
	r['PUT /items/:iid/custom/:fid'] = (i) => {
		const f = fields(i.body.sid).find((x) => x.id === i.params.fid);
		if (!f?.kind) return put(i);
		let value: string | null;
		try {
			value = parseKindValue(f, i.body.value);
		} catch (e) {
			if (e instanceof KindValueError) throw new MockError(400, 'invalid', e.message);
			throw e;
		}
		return put({ ...i, body: { ...i.body, value } });
	};

	// Required layout fields: refuse a create that leaves them empty (the Worker's 400 `required_fields`).
	const createItem = r['POST /spaces/:sid/items']!;
	r['POST /spaces/:sid/items'] = (i) => {
		const missing = missingRequiredFields(cfgOf(i.params.sid!), i.body.type, i.body);
		if (missing.length) throw Object.assign(new MockError(400, 'required_fields', `${requiredMessage(missing, i.body.type)}.`), { details: { required: missing } });
		return createItem(i);
	};
}
