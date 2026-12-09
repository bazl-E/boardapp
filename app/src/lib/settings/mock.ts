// Mock routes for the space settings screens added in feature round 3 (space removal, fields, import).
import { MockError, type MockServer } from '../mock/server';

type R = Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;

export function installSpaceMock(server: MockServer): void {
	const r = server.routes as R;

	r['DELETE /spaces/:sid'] = ({ params }) => {
		const s = server.st(params.sid!);
		if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can remove a space');
		server.spaces.delete(params.sid!);
		return null;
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
}
