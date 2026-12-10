import { parseCover } from '@boardapp/shared/cover';
import type { MockServer } from '../mock/mockServer';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Board extras in mock mode: the attachments list also returns the card cover picked for the item (the hidden
 * marker in its body), as the Worker does from the issue body it reads with the attachments lookup.
 */
export function installBoardMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	const list = r['GET /items/:iid/attachments'];
	if (!list) return;
	r['GET /items/:iid/attachments'] = (i) => {
		const out = list(i) as { attachments: unknown[] };
		let body = '';
		try {
			body = (server.findItem(i.params.iid!).it as { body?: string }).body ?? '';
		} catch {
			/* unknown item: no cover */
		}
		return { ...out, cover: parseCover(body) };
	};
}
