import { LiveHint } from '@boardapp/shared';
import { mockServer } from './api';
import { USERS } from './mock/seed';

export type LiveStatus = 'connecting' | 'open' | 'down';

/** Backoff for reconnects: 1s, 2s, 4s ... capped at 30s, with a little jitter. */
export function backoffMs(attempt: number, rand = Math.random): number {
	return Math.min(30_000, 1000 * 2 ** attempt) * (0.8 + 0.4 * rand());
}

/**
 * Connect to `/api/spaces/:sid/live`. Calls `onHint` for each valid hint and `onStatus` when the
 * socket opens or drops. After 3 failed tries the status is 'down' (the caller polls instead),
 * but it keeps retrying in the background.
 */
export function connectLive(sid: string, onHint: (h: LiveHint) => void, onStatus: (s: LiveStatus) => void): () => void {
	if (mockServer) return connectMock(sid, onHint, onStatus);
	let ws: WebSocket | null = null;
	let attempt = 0;
	let closed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const open = () => {
		if (closed) return;
		onStatus(attempt >= 3 ? 'down' : 'connecting');
		const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
		try {
			ws = new WebSocket(`${proto}//${location.host}/api/spaces/${encodeURIComponent(sid)}/live`);
		} catch {
			schedule();
			return;
		}
		ws.onopen = () => {
			attempt = 0;
			onStatus('open');
		};
		ws.onmessage = (ev) => {
			try {
				const r = LiveHint.safeParse(JSON.parse(String(ev.data)));
				if (r.success) onHint(r.data);
			} catch {
				/* ignore junk */
			}
		};
		ws.onclose = () => {
			ws = null;
			schedule();
		};
	};
	const schedule = () => {
		if (closed) return;
		attempt++;
		if (attempt >= 3) onStatus('down');
		timer = setTimeout(open, backoffMs(attempt));
	};
	open();
	return () => {
		closed = true;
		clearTimeout(timer);
		ws?.close();
	};
}

/** Mock: hints come from the in-memory server, and a pretend teammate moves a card every 45 seconds. */
function connectMock(sid: string, onHint: (h: LiveHint) => void, onStatus: (s: LiveStatus) => void): () => void {
	const server = mockServer!;
	const l = (s: string, h: LiveHint) => {
		if (s === sid) setTimeout(() => onHint(h), 50);
	};
	server.listeners.add(l);
	setTimeout(() => onStatus('open'), 100);
	const teammate = setInterval(() => {
		if (document.visibilityState !== 'visible') return;
		const st = server.spaces.get(sid);
		if (!st) return;
		const active = st.sprints.find((x) => x.state === 'active');
		const pool = st.items.filter((x) => x.state === 'OPEN' && (!active || x.sprintId === active.id) && x.type !== 'Epic');
		const it = pool[Math.floor(Math.random() * pool.length)];
		if (!it) return;
		const order = st.statuses.map((x) => x.id);
		const next = order[Math.min(order.length - 1, order.indexOf(it.statusId ?? '') + 1)] ?? null;
		server.setStatus(st, it, next, USERS[1]!);
		server.touch(st, it, USERS[1]!.login);
	}, 45_000);
	return () => {
		server.listeners.delete(l);
		clearInterval(teammate);
	};
}
