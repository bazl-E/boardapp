// Days-in-column dots: how long each card on the board has been in its current column, from the status history
// (GET /spaces/:sid/reports/history?ids=...). Only the cards on the board are read, 50 per request, and kept for
// the session; a card is read again only when it changed (its updatedAt moved) or after STALE_MS.
import type { Item, StatusOption, WorkingDays } from '@boardapp/shared';
import type { ItemHistory } from '@boardapp/shared/reports/history';
import { REPORT_IDS_MAX } from '@boardapp/shared/reports/history';
import { itemFacts } from '@boardapp/shared/reports/aggregate';
import { workingDuration } from '@boardapp/shared/reports/workdays';

const DAY = 86_400_000;
/** Re-read a card's history after this long even when it did not change (moves on github.com may not bump it). */
export const STALE_MS = 30 * 60_000;
/** At most this many history requests per board render pass (each reads up to 50 cards in one GitHub call). */
export const MAX_REQUESTS_PER_PASS = 4;

export interface CacheEntry {
	h: ItemHistory;
	updatedAt: string;
	at: number;
}

/** Which items need a fresh history read: missing, changed since the read, or older than STALE_MS. */
export function needsRead(items: Pick<Item, 'id' | 'updatedAt'>[], cache: Map<string, CacheEntry>, now: number): string[] {
	return items.filter((it) => {
		const c = cache.get(it.id);
		return !c || c.updatedAt !== it.updatedAt || now - c.at > STALE_MS;
	}).map((it) => it.id);
}

/** Split ids into request batches, capped per pass (the rest wait for the next pass). */
export function batches(ids: string[], size = REPORT_IDS_MAX, max = MAX_REQUESTS_PER_PASS): string[][] {
	const out: string[][] = [];
	for (let i = 0; i < ids.length && out.length < max; i += size) out.push(ids.slice(i, i + size));
	return out;
}

/**
 * Days the item has been in the column holding its current status: from the start of the latest unbroken run of
 * segments whose statuses all belong to that column, to `now`. Working days only when the space sets them.
 */
export function daysInColumn(item: Item, h: ItemHistory | undefined, statuses: StatusOption[], columnStatuses: string[], now: number, wd?: WorkingDays): number {
	const f = itemFacts(item, h, statuses, now);
	const inCol = new Set(columnStatuses);
	let since = f.segments[f.segments.length - 1]?.from ?? f.created;
	for (let i = f.segments.length - 1; i >= 0; i--) {
		const s = f.segments[i]!;
		if (!s.statusId || !inCol.has(s.statusId)) break;
		since = s.from;
	}
	return wd ? workingDuration(wd, since, now) : Math.max(0, (now - since) / DAY);
}

/** Dots for a number of days: none under a day, then 1, 2, 3 and 4 dots at 1, 3, 6 and 10 days. */
export function dotsFor(days: number): number {
	if (days < 1) return 0;
	if (days < 3) return 1;
	if (days < 6) return 2;
	if (days < 10) return 3;
	return 4;
}

/* ---- the session cache (memory plus sessionStorage) and the loader ---- */

const memory = new Map<string, Map<string, CacheEntry>>();
const storeKey = (sid: string) => `boardapp.board.days.${sid}`;

export function cacheFor(sid: string): Map<string, CacheEntry> {
	let m = memory.get(sid);
	if (!m) {
		m = new Map();
		try {
			const raw = sessionStorage.getItem(storeKey(sid));
			if (raw) for (const [k, v] of JSON.parse(raw) as [string, CacheEntry][]) m.set(k, v);
		} catch {
			/* storage blocked or bad JSON: start empty */
		}
		memory.set(sid, m);
	}
	return m;
}

function persist(sid: string, m: Map<string, CacheEntry>): void {
	try {
		// Keep the newest 1,000 entries so the stored copy stays small.
		sessionStorage.setItem(storeKey(sid), JSON.stringify([...m.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 1000)));
	} catch {
		/* storage full or blocked: the memory copy still serves this tab */
	}
}

const inFlight = new Set<string>();

/** Read the history of the given board items that need it. `fetchPage(ids)` calls the history route. */
export async function loadDays(sid: string, items: Item[], fetchPage: (ids: string[]) => Promise<ItemHistory[]>, now = Date.now()): Promise<Map<string, CacheEntry>> {
	const cache = cacheFor(sid);
	const todo = needsRead(items, cache, now).filter((id) => !inFlight.has(id));
	if (!todo.length) return cache;
	const byId = new Map(items.map((i) => [i.id, i]));
	for (const ids of batches(todo)) {
		ids.forEach((id) => inFlight.add(id));
		try {
			const hs = await fetchPage(ids);
			const got = new Map(hs.map((h) => [h.id, h]));
			for (const id of ids) {
				const it = byId.get(id);
				// An item GitHub returned no history for still gets an entry (no events), so it is not asked again.
				const h = got.get(id) ?? { id, createdAt: it?.createdAt ?? it?.updatedAt ?? new Date(now).toISOString(), closedAt: null, events: [], truncated: false };
				cache.set(id, { h, updatedAt: it?.updatedAt ?? '', at: now });
			}
		} finally {
			ids.forEach((id) => inFlight.delete(id));
		}
	}
	persist(sid, cache);
	return cache;
}
