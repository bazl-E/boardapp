import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

/**
 * One room per space. Browsers connect over WebSocket (Hibernation API, so idle sockets cost
 * nothing); the Worker POSTs hints to `/broadcast` and the room forwards them to every socket.
 * Hints carry ids only, never item data (each browser refetches with its own access).
 *
 * Socket attachment: `{ login, connectedAt, checkedAt }`. Access is re-checked by the Worker
 * route on connect; the 30-minute re-check is left to the live-updates milestone.
 */
export interface SocketMeta {
	login: string;
	connectedAt: number;
	checkedAt: number;
}

export class SpaceRoom extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Answer keep-alive pings without waking the object.
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	async fetch(req: Request): Promise<Response> {
		const url = new URL(req.url);
		if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
			const pair = new WebSocketPair();
			const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
			const login = url.searchParams.get('login') ?? 'unknown';
			this.ctx.acceptWebSocket(server, [login]);
			const meta: SocketMeta = { login, connectedAt: Date.now(), checkedAt: Date.now() };
			server.serializeAttachment(meta);
			return new Response(null, { status: 101, webSocket: client });
		}
		if (req.method === 'POST' && url.pathname === '/broadcast') {
			const hint = await req.text();
			const sent = this.broadcast(hint);
			return Response.json({ sent });
		}
		if (req.method === 'POST' && url.pathname === '/presence') {
			// Who is viewing an item: heartbeats kept in memory (lost on hibernation, which only drops stale viewers).
			const p = (await req.json()) as { itemId: string; login: string; name?: string | null; avatarUrl?: string | null; leave?: boolean };
			return Response.json({ viewers: this.presence(p, Date.now()) });
		}
		if (req.method === 'GET' && url.pathname === '/count') {
			return Response.json({ sockets: this.ctx.getWebSockets().length });
		}
		return new Response('not found', { status: 404 });
	}

	private viewing = new Map<string, Map<string, { login: string; name: string | null; avatarUrl: string | null; at: number }>>();

	/** Record (or with `leave` drop) a viewer's heartbeat and return who viewed the item in the last 45 seconds. */
	presence(p: { itemId: string; login: string; name?: string | null; avatarUrl?: string | null; leave?: boolean }, now: number) {
		const m = this.viewing.get(p.itemId) ?? new Map();
		if (p.leave) m.delete(p.login);
		else m.set(p.login, { login: p.login, name: p.name ?? null, avatarUrl: p.avatarUrl ?? null, at: now });
		for (const [k, v] of m) if (now - v.at > 45_000) m.delete(k);
		if (m.size) this.viewing.set(p.itemId, m);
		else this.viewing.delete(p.itemId);
		return [...m.values()].map(({ at: _at, ...u }) => u);
	}

	/** Send a JSON string to every open socket. Returns how many got it. */
	broadcast(message: string): number {
		let sent = 0;
		for (const ws of this.ctx.getWebSockets()) {
			try {
				ws.send(message);
				sent++;
			} catch {
				/* socket already gone */
			}
		}
		return sent;
	}

	async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer): Promise<void> {
		// Clients only listen. 'ping' is answered by the auto-response above.
	}

	async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
		} catch {
			/* already closed */
		}
	}

	async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
		try {
			ws.close(1011, 'error');
		} catch {
			/* already closed */
		}
	}
}

/** Presence heartbeat for an item in a space's room; returns the current viewers. */
export async function roomPresence(env: Env, spaceId: string, p: { itemId: string; login: string; name?: string | null; avatarUrl?: string | null; leave?: boolean }) {
	const stub = env.SPACE_ROOM.get(env.SPACE_ROOM.idFromName(spaceId));
	const r = await stub.fetch('https://room/presence', { method: 'POST', body: JSON.stringify(p) });
	return ((await r.json()) as { viewers: { login: string; name: string | null; avatarUrl: string | null }[] }).viewers;
}

/** Send a hint to a space's room. Call through `c.executionCtx.waitUntil(...)` after GitHub confirms a write. */
export async function sendHint(env: Env, spaceId: string, hint: unknown): Promise<void> {
	const stub = env.SPACE_ROOM.get(env.SPACE_ROOM.idFromName(spaceId));
	await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(hint) });
}
