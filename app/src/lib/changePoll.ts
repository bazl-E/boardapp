import { api } from './api';

export interface ChangePollOptions {
	sid: string;
	/** When the item list was last fetched (ms since epoch, 0 when not yet): the first `since`. */
	listFetchedAt: () => number;
	/** Something changed that ids cannot describe: refetch the whole list. */
	onFull: () => unknown;
	/** These issue ids changed: refetch only them. */
	onIds: (ids: string[]) => unknown;
	intervalMs?: number;
	/** When the changes route fails, refetch the whole list at most this often instead. */
	fallbackMs?: number;
	fetchChanges?: (sid: string, since: string) => Promise<{ ids: string[]; full: boolean; now: string }>;
	doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
	now?: () => number;
}

/** Overlap for clock differences between this browser and the Worker; refetching an item twice is harmless. */
const SKEW_MS = 10_000;

/**
 * Poll `GET /spaces/:sid/changes` every 30 seconds while the tab is visible, and once when it becomes
 * visible again (REV-04). Each answer's `now` is the next `since`. If the route fails, fall back to a full
 * list refetch at most every 60 seconds. Returns a stop function.
 */
export function startChangePoll(o: ChangePollOptions): () => void {
	const doc = o.doc ?? document;
	const now = o.now ?? Date.now;
	const fetchChanges = o.fetchChanges ?? ((sid, since) => api('GET /spaces/:sid/changes', { params: { sid }, query: { since } }));
	const fallbackMs = o.fallbackMs ?? 60_000;
	let since: string | null = null;
	let running = false;
	let stopped = false;
	let lastFull = now();

	async function tick() {
		if (stopped || running || doc.visibilityState !== 'visible') return;
		if (!since) {
			const t = o.listFetchedAt();
			if (!t) return;
			since = new Date(t - SKEW_MS).toISOString();
		}
		running = true;
		try {
			const r = await fetchChanges(o.sid, since);
			if (stopped) return;
			since = r.now;
			if (r.full) {
				lastFull = now();
				await o.onFull();
			} else if (r.ids.length) await o.onIds(r.ids);
		} catch {
			if (!stopped && now() - lastFull >= fallbackMs) {
				lastFull = now();
				await o.onFull();
			}
		} finally {
			running = false;
		}
	}

	const timer = setInterval(() => void tick(), o.intervalMs ?? 30_000);
	const onVisible = () => {
		if (doc.visibilityState === 'visible') void tick();
	};
	doc.addEventListener('visibilitychange', onVisible);
	return () => {
		stopped = true;
		clearInterval(timer);
		doc.removeEventListener('visibilitychange', onVisible);
	};
}
