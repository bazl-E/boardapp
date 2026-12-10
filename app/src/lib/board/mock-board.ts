import { CoverMapFull, setCoverEntry, stripCover } from '@boardapp/shared/cover';
import { MockError, type MockServer } from '../mock/mockServer';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Board extras in mock mode, like the Worker (handlers/items-cover.ts): card covers live in the space settings'
 * `covers` map, written by PUT /items/:iid/cover (writers, not only admins; the cap; entries of items that left the
 * space are dropped). The admin settings patch cannot change `covers`, and saving an item body removes an old body
 * cover marker.
 */
export function installBoardMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;

	r['PUT /items/:iid/cover'] = ({ params, body }) => {
		const s = server.st(body.sid);
		if (s.permission === 'read') throw new MockError(403, 'forbidden', 'You need write access to this space to change card covers');
		if (!s.items.some((x) => x.id === params.iid)) throw new MockError(404, 'not_found', 'This item is not in the space');
		const live = new Set(s.items.map((x) => x.id));
		try {
			const covers = setCoverEntry(s.config.covers, params.iid!, body.cover ?? null, (id) => !live.has(id));
			s.config = { ...s.config, covers, rev: s.config.rev + 1 };
		} catch (e) {
			if (e instanceof CoverMapFull) throw new MockError(409, 'covers_full', e.message);
			throw e;
		}
		server.emit(s.space.id, { t: 'config', rev: s.config.rev, by: 'mock', at: new Date().toISOString() });
		return { rev: s.config.rev, covers: structuredClone(s.config.covers ?? {}) };
	};

	const patchConfig = r['PATCH /spaces/:sid/config'];
	if (patchConfig)
		r['PATCH /spaces/:sid/config'] = (i) => {
			if (i.body?.patch && 'covers' in i.body.patch) {
				const { covers: _c, ...patch } = i.body.patch;
				return patchConfig({ ...i, body: { ...i.body, patch } });
			}
			return patchConfig(i);
		};

	const patchItem = r['PATCH /items/:iid'];
	if (patchItem) r['PATCH /items/:iid'] = (i) => (typeof i.body?.body === 'string' ? patchItem({ ...i, body: { ...i.body, body: stripCover(i.body.body) } }) : patchItem(i));
}
