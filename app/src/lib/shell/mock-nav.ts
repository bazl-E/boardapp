import type { Attachment, SavedFilter, SpaceAttachment, Star } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import { ME } from '../mock/seed';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;
type StoredFilter = MockServer['filters'][number] & { description?: string | null; viewers?: string[]; editors?: string[]; owner?: string; canEdit?: boolean };

/**
 * Navigation routes in mock mode (wave 5, batch E): stars, saved filter description and sharing, and the
 * attachments of a whole space. Stars sit on each mock space (`myStars`) so they survive the session snapshot.
 *
 * A filter with `owner` set to someone else stands for one shared with the mock user (tests push one through
 * `window.__mock.filters`): `canEdit` makes the mock user an editor, otherwise a viewer.
 */
export function installNavMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;

	/* stars */
	type WithStars = { myStars?: Star[] };
	const starsOf = (sid: string) => ((server.st(sid) as unknown as WithStars).myStars ??= []);
	const allSpaces = () => [...server.spaces.keys()];
	r['GET /me/stars'] = () => ({ stars: allSpaces().flatMap((sid) => structuredClone(starsOf(sid))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
	r['PUT /me/stars'] = ({ body }) => {
		if (!server.spaces.has(body.spaceId)) throw new MockError(404, 'not_found', 'Space not found');
		if (body.kind === 'space' && body.targetId !== body.spaceId) throw new MockError(400, 'invalid', 'A space star names the space as its target');
		const list = starsOf(body.spaceId);
		const old = list.find((s) => s.kind === body.kind && s.targetId === body.targetId);
		const star: Star = {
			kind: body.kind,
			targetId: body.targetId,
			spaceId: body.spaceId,
			key: body.kind === 'item' ? (body.key ?? null) : null,
			title: body.title ?? null,
			createdAt: old?.createdAt ?? new Date().toISOString()
		};
		(server.st(body.spaceId) as unknown as WithStars).myStars = [...list.filter((s) => s !== old), star];
		return structuredClone(star);
	};
	r['DELETE /me/stars'] = ({ body }) => {
		for (const sid of allSpaces()) {
			const st = server.st(sid) as unknown as WithStars;
			st.myStars = starsOf(sid).filter((s) => !(s.kind === body.kind && s.targetId === body.targetId));
		}
		return null;
	};

	/* saved filters: description, viewers and editors */
	const view = (f: StoredFilter): SavedFilter => {
		const mine = !f.owner || f.owner === ME.login;
		return {
			id: f.id,
			name: f.name,
			query: f.query,
			spaceId: f.spaceId,
			starred: mine && f.starred,
			description: f.description ?? null,
			owner: f.owner ?? ME.login,
			access: mine ? 'owner' : f.canEdit ? 'edit' : 'view',
			...(mine ? { viewers: [...(f.viewers ?? [])], editors: [...(f.editors ?? [])] } : {})
		};
	};
	const shares = (f: StoredFilter, body: { viewers?: string[]; editors?: string[] }) => {
		if (body.viewers === undefined && body.editors === undefined) return;
		const lc = (s: string) => s.toLowerCase();
		const ed = [...new Set((body.editors ?? []).filter((l) => lc(l) !== lc(ME.login)))];
		f.editors = ed;
		f.viewers = [...new Set((body.viewers ?? []).filter((l) => lc(l) !== lc(ME.login) && !ed.some((e) => lc(e) === lc(l))))];
	};
	const list = () => server.filters as StoredFilter[];
	const getFilters = r['GET /filters']!;
	r['GET /filters'] = (i) => {
		getFilters(i);
		return { filters: list().map(view) };
	};
	const post = r['POST /filters']!;
	r['POST /filters'] = (i) => {
		const made = post(i) as { id: string };
		const f = list().find((x) => x.id === made.id)!;
		f.description = i.body.description?.trim() || null;
		shares(f, i.body);
		return view(f);
	};
	const patch = r['PATCH /filters']!;
	r['PATCH /filters'] = (i) => {
		const f = list().find((x) => x.id === i.body.id);
		if (!f) throw new MockError(404, 'not_found', 'Filter not found');
		const mine = !f.owner || f.owner === ME.login;
		if (!mine && !f.canEdit) throw new MockError(403, 'forbidden', 'You can run this filter but not change it. Ask its owner to make you an editor.');
		if (!mine && ['starred', 'spaceId', 'viewers', 'editors'].some((k) => i.body[k] !== undefined)) throw new MockError(403, 'forbidden', 'Only the owner can star, move or share this filter');
		patch(i);
		if (i.body.description !== undefined) f.description = i.body.description?.trim() || null;
		if (mine) shares(f, i.body);
		return view(f);
	};
	const del = r['DELETE /filters']!;
	r['DELETE /filters'] = (i) => {
		const f = list().find((x) => x.id === i.body.id);
		if (f && f.owner && f.owner !== ME.login) return null; // only the owner deletes
		return del(i);
	};

	/* every attachment of a space (Attachments tab) */
	r['GET /spaces/:sid/attachments'] = ({ params }) => {
		const s = server.st(params.sid!);
		const store = (server as unknown as { attachments?: { list(id: string): Attachment[] } }).attachments;
		const attachments: SpaceAttachment[] = s.items.flatMap((it) => {
			const item = server.toItem(s, it);
			return (store?.list(item.id) ?? []).map((a) => ({ ...a, repo: item.repoName, number: item.number }));
		});
		return { attachments, partial: false };
	};
}
