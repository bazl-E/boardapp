// Top bar menus: Recent (viewed items by day) and the search dropdown (recent items, then live results).
import type { Item } from '@boardapp/shared';
import type { RecentView } from '../foryou/recent';

export type DayGroup = 'Today' | 'Yesterday' | 'Earlier';

/** Local YYYY-MM-DD of a date (the viewer's time zone). */
function localDay(d: Date): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Recent views grouped Today / Yesterday / Earlier by the viewer's local day, newest first, empty groups left out. */
export function groupRecentByDay(list: RecentView[], now = new Date()): { group: DayGroup; items: RecentView[] }[] {
	const today = localDay(now);
	const y = new Date(now);
	y.setDate(y.getDate() - 1);
	const yesterday = localDay(y);
	const out: Record<DayGroup, RecentView[]> = { Today: [], Yesterday: [], Earlier: [] };
	for (const v of [...list].sort((a, b) => b.at.localeCompare(a.at))) {
		const t = new Date(v.at);
		const d = Number.isNaN(t.getTime()) ? '' : localDay(t);
		out[d === today ? 'Today' : d === yesterday ? 'Yesterday' : 'Earlier'].push(v);
	}
	return (['Today', 'Yesterday', 'Earlier'] as const).filter((g) => out[g].length).map((g) => ({ group: g, items: out[g] }));
}

export interface Suggestion {
	key: string;
	title: string;
	spaceKey: string;
	href: string;
	type?: string | null;
	closed?: boolean;
}

/** Item page path for a space and item key (`APP-web-4` opens `/s/APP/item/web-4`). */
export function itemHref(spaceKey: string, key: string): string {
	const seg = key.toUpperCase().startsWith(spaceKey.toUpperCase() + '-') ? key.slice(spaceKey.length + 1) : key;
	return `/s/${spaceKey}/item/${encodeURIComponent(seg)}`;
}

/**
 * Items already loaded in the app that match the typed text: an exact key first, then keys that start with it, then
 * titles containing every word. At most `limit`.
 */
export function matchLoaded(spaces: { spaceKey: string; items: Pick<Item, 'key' | 'title' | 'type' | 'state' | 'updatedAt'>[] }[], text: string, limit = 6): Suggestion[] {
	const t = text.trim().toLowerCase();
	if (!t) return [];
	const words = t.split(/\s+/);
	const scored: { s: Suggestion; score: number; at: string }[] = [];
	for (const sp of spaces) {
		for (const it of sp.items) {
			const k = it.key.toLowerCase();
			const title = it.title.toLowerCase();
			const score = k === t ? 0 : k.startsWith(t) ? 1 : words.every((w) => title.includes(w) || k.includes(w)) ? 2 : -1;
			if (score < 0) continue;
			scored.push({ s: { key: it.key, title: it.title, spaceKey: sp.spaceKey, href: itemHref(sp.spaceKey, it.key), type: it.type, closed: it.state === 'CLOSED' }, score, at: it.updatedAt });
		}
	}
	return scored
		.sort((a, b) => a.score - b.score || b.at.localeCompare(a.at))
		.slice(0, limit)
		.map((x) => x.s);
}

/** Add server results after the loaded ones, without repeating a key, up to `limit`. */
export function mergeSuggestions(first: Suggestion[], more: Suggestion[], limit = 8): Suggestion[] {
	const seen = new Set(first.map((s) => s.key.toLowerCase()));
	return [...first, ...more.filter((s) => !seen.has(s.key.toLowerCase()) && (seen.add(s.key.toLowerCase()), true))].slice(0, limit);
}
