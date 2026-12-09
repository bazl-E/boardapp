import type { User } from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import { ME, USERS } from '../mock/seed';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Watchers and votes in mock mode. The signed-in user's own watch is the item's `watching` flag; others added from
 * the watcher list sit in `watchers` (logins), votes in `voters` (logins), both on the mock item.
 */
export function installSocialMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	type Social = { watching?: boolean; watchers?: string[]; voters?: string[] };
	const people = (): User[] => [ME, ...USERS.filter((u) => u.login !== ME.login)];
	const view = (it: Social) => {
		const logins = new Set([...(it.watchers ?? []), ...(it.watching ? [ME.login] : [])]);
		return {
			watchers: people().filter((u) => logins.has(u.login)).map((u) => ({ login: u.login, name: u.name ?? null, avatarUrl: u.avatarUrl ?? null })),
			votes: it.voters?.length ?? 0,
			voted: !!it.voters?.includes(ME.login)
		};
	};
	r['GET /items/:iid/social'] = ({ params }) => view(server.findItem(params.iid!).it as Social);
	const vote = (iid: string, on: boolean) => {
		const { it } = server.findItem(iid);
		const x = it as Social;
		const rest = (x.voters ?? []).filter((l) => l !== ME.login);
		x.voters = on ? [...rest, ME.login] : rest;
		return { ok: true };
	};
	// Presence: you, plus a pretend teammate who always has APP-7 open.
	r['PUT /items/:iid/presence'] = ({ params, body }) => {
		const { it } = server.findItem(params.iid!);
		const me = body.leave ? [] : [{ login: ME.login, name: ME.name ?? null, avatarUrl: ME.avatarUrl ?? null }];
		const mate = USERS.find((u) => u.login !== ME.login);
		return { viewers: [...me, ...(it.key === 'APP-7' && mate ? [{ login: mate.login, name: mate.name ?? null, avatarUrl: mate.avatarUrl ?? null }] : [])] };
	};
	r['PUT /items/:iid/vote'] = ({ params }) => vote(params.iid!, true);
	r['DELETE /items/:iid/vote'] = ({ params }) => vote(params.iid!, false);
	const watcher = (iid: string, login: string, on: boolean) => {
		const { s, it } = server.findItem(iid);
		server.write(s);
		const known = people().find((u) => u.login.toLowerCase() === login.toLowerCase());
		if (!known) throw new MockError(400, 'invalid', `${login} has not signed in to the app yet`);
		const x = it as Social;
		if (known.login === ME.login) x.watching = on;
		else {
			const rest = (x.watchers ?? []).filter((l) => l !== known.login);
			x.watchers = on ? [...rest, known.login] : rest;
		}
		return { ok: true };
	};
	r['PUT /items/:iid/watchers'] = ({ params, body }) => watcher(params.iid!, body.login, true);
	r['DELETE /items/:iid/watchers'] = ({ params, body }) => watcher(params.iid!, body.login, false);
}
