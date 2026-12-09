import type { MockServer } from '../mock/mockServer';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Archived items in mock mode: hidden from the space's item list (board and backlog), listed and restored here.
 * The flag sits on the mock item (`archived`), so it survives the mock's session snapshot.
 */
export function installArchiveMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	const isArchived = (sid: string, id: string) => !!(server.st(sid).items.find((x) => x.id === id) as { archived?: boolean } | undefined)?.archived;
	const list = r['GET /spaces/:sid/items']!;
	r['GET /spaces/:sid/items'] = (i) => {
		const out = list(i) as { items: { id: string }[]; cursor: string | null };
		return { ...out, items: out.items.filter((x) => !isArchived(i.params.sid!, x.id)) };
	};
	const set = (iid: string, v: boolean) => {
		const { s, it } = server.findItem(iid);
		server.write(s);
		(it as { archived?: boolean }).archived = v || undefined;
		server.touch(s, it);
		return { ok: true };
	};
	r['POST /items/:iid/archive'] = ({ params }) => set(params.iid!, true);
	r['DELETE /items/:iid/archive'] = ({ params }) => set(params.iid!, false);
	r['GET /spaces/:sid/archived'] = ({ params }) => {
		const s = server.st(params.sid!);
		return { items: s.items.filter((x) => (x as { archived?: boolean }).archived).map((x) => server.toItem(s, x)) };
	};
}
