import type { LiveHint } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import type { AppEnv, Session } from './env';
import { GitHub } from './github';
import { sendHint } from './space-room';

/** GitHub client for the signed-in user. */
export function gh(session: Session): GitHub {
	return new GitHub(session.token);
}

/** Fire-and-forget hint to a space's room, after GitHub confirmed a write. */
export function hint(c: Context<AppEnv>, spaceId: string, h: LiveHint): void {
	const p = sendHint(c.env, spaceId, h).catch((e) => console.warn('hint failed', String(e)));
	try {
		c.executionCtx.waitUntil(p);
	} catch {
		/* no execution context (unit tests): the promise still runs */
	}
}

export function itemsHint(c: Context<AppEnv>, spaceId: string, session: Session, ids: string[]): void {
	if (ids.length) hint(c, spaceId, { t: 'items', ids, by: session.user.login, at: new Date().toISOString() });
}

/** Run promises with a small concurrency limit (GitHub allows 100 concurrent, Workers 6 open connections). */
export async function mapLimit<T, R>(list: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(list.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
		while (next < list.length) {
			const i = next++;
			out[i] = await fn(list[i]!, i);
		}
	});
	await Promise.all(workers);
	return out;
}

export function today(): string {
	return new Date().toISOString().slice(0, 10);
}
