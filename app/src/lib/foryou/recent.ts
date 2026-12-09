// Recently viewed work items, kept per browser in localStorage (last 20, newest first).
//
// Recording: `recordRecentView({ key: 'APP-4' })` from anywhere an item is opened. The item page route
// (`/s/[key]/item/[n]`, through its `+page.ts` load) records every open, so `/browse/APP-4` links count too.
// The item view can call it again with `title` once the item has loaded, so the For you page can show the
// title without a lookup.
//
// Reading: `recentViews()`; the For you page resolves the latest titles and statuses with GET /search.

export interface RecentView {
	/** Item key, e.g. APP-4 or APP-web-12. */
	key: string;
	/** Space key, for grouping. */
	spaceKey: string;
	/** Title when the caller knew it. */
	title?: string;
	/** Where to open it again. */
	href: string;
	/** ISO time of the last view. */
	at: string;
}

export const RECENT_STORE = 'boardapp:recent-items';
export const RECENT_MAX = 20;
/** Fired on window after every change, so open pages can refresh. */
export const RECENT_EVENT = 'boardapp:recent-items';

function storage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function recentViews(): RecentView[] {
	const s = storage();
	if (!s) return [];
	try {
		const v = JSON.parse(s.getItem(RECENT_STORE) ?? '[]') as unknown;
		if (!Array.isArray(v)) return [];
		return v.filter((x): x is RecentView => !!x && typeof x.key === 'string' && typeof x.href === 'string').slice(0, RECENT_MAX);
	} catch {
		return [];
	}
}

/** Add or move an item to the top of the list. Keeps a known title when the new call has none. */
export function recordRecentView(v: { key: string; spaceKey?: string; title?: string; href?: string; at?: Date }): RecentView[] {
	const key = v.key.trim();
	if (!key) return recentViews();
	const list = recentViews();
	const old = list.find((x) => x.key.toLowerCase() === key.toLowerCase());
	const entry: RecentView = {
		key,
		spaceKey: v.spaceKey ?? key.split('-')[0] ?? '',
		title: v.title ?? old?.title,
		href: v.href ?? `/browse/${encodeURIComponent(key)}`,
		at: (v.at ?? new Date()).toISOString()
	};
	const next = [entry, ...list.filter((x) => x !== old)].slice(0, RECENT_MAX);
	const s = storage();
	try {
		s?.setItem(RECENT_STORE, JSON.stringify(next));
	} catch {
		/* full or blocked: keep going without history */
	}
	if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RECENT_EVENT));
	return next;
}

export function clearRecentViews(): void {
	try {
		storage()?.removeItem(RECENT_STORE);
	} catch {
		/* ignore */
	}
	if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RECENT_EVENT));
}

/** Item key for an item route: space `APP` and segment `4` or `web-4` give `APP-4` or `APP-web-4`. */
export function keyFromRoute(spaceKey: string, segment: string): string | null {
	if (!/^(?:[A-Za-z0-9._-]+-)?\d+$/.test(segment)) return null;
	return `${spaceKey.toUpperCase()}-${segment}`;
}

/** A query that finds the given keys, for GET /search. */
export function keysQuery(keys: string[]): string | null {
	const safe = keys.filter((k) => /^[A-Za-z0-9._-]+$/.test(k));
	return safe.length ? `key IN (${safe.map((k) => `"${k}"`).join(', ')})` : null;
}
