// Loads the space's history for the Reports tab, page by page, and keeps it for the rest of the session.
import type { ItemHistory } from '@boardapp/shared/reports/history';
import { api, mockServer } from '#lib/api.js';
import { installReportsMock } from './mock';

if (mockServer) installReportsMock(mockServer);

const memory = new Map<string, ItemHistory[]>();
const storeKey = (sid: string) => `boardapp.reports.history.${sid}`;
/** At most this many pages per load (100 to 200 items each on the Worker): about 20,000 items. */
const MAX_PAGES = 200;

function fromStorage(sid: string): ItemHistory[] | null {
	try {
		const raw = sessionStorage.getItem(storeKey(sid));
		return raw ? (JSON.parse(raw) as ItemHistory[]) : null;
	} catch {
		return null;
	}
}

export function cachedHistory(sid: string): ItemHistory[] | null {
	const hit = memory.get(sid) ?? fromStorage(sid);
	if (hit) memory.set(sid, hit);
	return hit;
}

export function forgetHistory(sid: string): void {
	memory.delete(sid);
	try {
		sessionStorage.removeItem(storeKey(sid));
	} catch {
		/* storage blocked */
	}
}

/** Page through `GET /spaces/:sid/reports/history`; `onProgress(loaded)` after each page. */
export async function loadHistory(sid: string, onProgress: (loaded: number) => void, signal?: AbortSignal): Promise<ItemHistory[]> {
	const hit = cachedHistory(sid);
	if (hit) return hit;
	const all: ItemHistory[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < MAX_PAGES; page++) {
		if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
		const res = await api('GET /spaces/:sid/reports/history', { params: { sid }, query: cursor ? { cursor } : {} });
		all.push(...res.items);
		onProgress(all.length);
		if (!res.cursor) break;
		cursor = res.cursor;
	}
	memory.set(sid, all);
	try {
		sessionStorage.setItem(storeKey(sid), JSON.stringify(all));
	} catch {
		/* too big for session storage: the in-memory copy still serves this tab */
	}
	return all;
}
