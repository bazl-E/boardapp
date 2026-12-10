// Mock routes for the space settings screens added in feature round 3 (space removal, fields, import).
import type { CustomField } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import { installCustomFieldMock, MOCK_CUSTOM_FIELDS } from '../item/mock-custom';
import { installFieldKindsMock } from '../item/mock-kinds';
import { ME } from '../mock/seed';

type R = Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;

export function installSpaceMock(server: MockServer): void {
	const r = server.routes as R;

	// Automation consent (webhook automation acts as the admin who turned it on) and the automation log.
	type AutoSt = { automationLog?: { at: string; event: string; outcome: 'done' | 'skipped'; detail: string }[] };
	const autoState = (sid: string) => {
		const s = server.st(sid) as ReturnType<MockServer['st']> & AutoSt;
		return { actor: structuredClone(s.config.automation.actor ?? null), log: structuredClone(s.automationLog ?? []) };
	};
	const setActor = (sid: string, actor: { login: string; consentedAt: string } | null) => {
		const s = server.st(sid);
		s.config = { ...s.config, automation: { ...s.config.automation, actor }, rev: s.config.rev + 1 };
	};
	r['GET /spaces/:sid/automation'] = ({ params }) => autoState(params.sid!);
	r['PUT /spaces/:sid/automation/actor'] = ({ params }) => {
		if (server.st(params.sid!).permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can run automation as themselves');
		setActor(params.sid!, { login: ME.login, consentedAt: new Date().toISOString() });
		return autoState(params.sid!);
	};
	r['DELETE /spaces/:sid/automation/actor'] = ({ params }) => {
		const s = server.st(params.sid!);
		if (s.permission !== 'admin' && s.config.automation.actor?.login !== ME.login) throw new MockError(403, 'forbidden', 'Only space admins can turn this off');
		setActor(params.sid!, null);
		return autoState(params.sid!);
	};

	r['DELETE /spaces/:sid'] = ({ params }) => {
		const s = server.st(params.sid!);
		if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can remove a space');
		server.spaces.delete(params.sid!);
		return null;
	};

	// Custom fields per space (the item mock's list is the seed); created, renamed and deleted from the Fields screen.
	const fieldsOf = (sid: string): CustomField[] => {
		const s = server.st(sid) as ReturnType<MockServer['st']> & { customFields?: CustomField[] };
		return (s.customFields ??= structuredClone(MOCK_CUSTOM_FIELDS));
	};
	installCustomFieldMock(server, fieldsOf);
	const nameTaken = (sid: string, name: string, except?: string) => {
		if (fieldsOf(sid).some((f) => f.id !== except && f.name.toLowerCase() === name.trim().toLowerCase()))
			throw new MockError(409, 'conflict', `The Project already has a field named "${name.trim()}"`);
	};
	const findField = (sid: string, fid: string) => {
		const f = fieldsOf(sid).find((x) => x.id === fid);
		if (!f) throw new MockError(404, 'not_found', 'No such custom field in this Project');
		return f;
	};
	let seq = 0;
	const oid = () => `o_${Date.now().toString(36)}${seq++}`;
	r['POST /spaces/:sid/fields'] = ({ params, body }) => {
		nameTaken(params.sid!, body.name);
		if (body.dataType === 'SINGLE_SELECT' && !body.options?.length) throw new MockError(400, 'invalid', 'A single select field needs at least one option');
		const f: CustomField = {
			id: `F_${Date.now().toString(36)}${seq++}`,
			name: body.name.trim(),
			dataType: body.dataType,
			...(body.dataType === 'SINGLE_SELECT' ? { options: body.options.map((o: { name: string; color?: string }) => ({ id: oid(), name: o.name, color: o.color ?? 'GRAY' })) } : {})
		};
		fieldsOf(params.sid!).push(f);
		return structuredClone(f);
	};
	r['PATCH /spaces/:sid/fields/:fid'] = ({ params, body }) => {
		const f = findField(params.sid!, params.fid!);
		if (body.name) {
			nameTaken(params.sid!, body.name, f.id);
			f.name = body.name.trim();
		}
		if (body.options) {
			const cur = new Map((f.options ?? []).map((o) => [o.id, o]));
			// Like the Worker: an existing option neither kept nor named in `deletes` is a conflict.
			const kept = new Set(body.options.map((o: { id?: string }) => o.id).filter(Boolean));
			const named = new Set<string>(body.deletes ?? []);
			const unknown = (f.options ?? []).filter((o) => !kept.has(o.id) && !named.has(o.id));
			if (unknown.length) throw new MockError(409, 'conflict', `Options changed on GitHub since you opened this page (${unknown.map((o) => o.name).join(', ')}); reload and try again`);
			f.options = body.options.map((o: { id?: string; name: string; color?: string }) => ({ id: o.id && cur.has(o.id) ? o.id : oid(), name: o.name, color: o.color ?? cur.get(o.id ?? '')?.color ?? 'GRAY' }));
		}
		return structuredClone(f);
	};
	r['DELETE /spaces/:sid/fields/:fid'] = ({ params }) => {
		const list = fieldsOf(params.sid!);
		const f = findField(params.sid!, params.fid!);
		list.splice(list.indexOf(f), 1);
		for (const it of server.st(params.sid!).items) if (it.custom) delete it.custom[f.id];
		return null;
	};

	// Custom label work types (config.workTypes.levels names the seed list does not have), as the Worker adds them.
	const workTypes = r['GET /spaces/:sid/work-types']!;
	r['GET /spaces/:sid/work-types'] = (i) => {
		const out = workTypes(i) as { mode: string; workTypes: { id: string; name: string; level: number; source: string; color?: string | null }[] };
		const s = server.st(i.params.sid!);
		const list = [...out.workTypes];
		for (const [name, level] of Object.entries(s.config.workTypes.levels))
			if (!list.some((t) => t.name.toLowerCase() === name.toLowerCase())) list.push({ id: `label:type:${name.toLowerCase()}`, name, level, source: 'label', color: '#ededed' });
		return { ...out, workTypes: list };
	};

	// Name and key live in the config and in the space row (the Worker updates its D1 row the same way).
	const patchConfig = r['PATCH /spaces/:sid/config']!;
	r['PATCH /spaces/:sid/config'] = (i) => {
		const out = patchConfig(i);
		const s = server.st(i.params.sid!);
		if (i.body.patch.name) s.space.name = i.body.patch.name;
		if (i.body.patch.key && i.body.patch.key !== s.space.key) {
			const old = s.space.key;
			s.space.key = i.body.patch.key;
			for (const it of s.items) if (it.key.startsWith(`${old}-`)) it.key = `${s.space.key}-${it.key.slice(old.length + 1)}`;
		}
		return out;
	};

	// Batch F: field kinds and Required layout fields (wraps the field routes above).
	installFieldKindsMock(server);
}
