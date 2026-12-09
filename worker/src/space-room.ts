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
		if (req.method === 'GET' && url.pathname === '/count') {
			return Response.json({ sockets: this.ctx.getWebSockets().length });
		}
		return new Response('not found', { status: 404 });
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

/** Send a hint to a space's room. Call through `c.executionCtx.waitUntil(...)` after GitHub confirms a write. */
export async function sendHint(env: Env, spaceId: string, hint: unknown): Promise<void> {
	const stub = env.SPACE_ROOM.get(env.SPACE_ROOM.idFromName(spaceId));
	await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify(hint) });
}
