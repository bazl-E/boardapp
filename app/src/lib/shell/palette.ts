// Command palette entries and ranking (Ctrl or Cmd+K): jump to a space, a work item key, a saved filter, or run an action.
import { parseKey } from '@boardapp/shared';

export type PaletteEntry = { id: string; group: 'Actions' | 'Spaces' | 'Work items' | 'Filters' | 'Search'; label: string; hint?: string; href?: string; action?: string };

export interface PaletteSources {
	spaces: { key: string; name: string }[];
	filters: { id: string; name: string; href: string }[];
	shortcutsOn: boolean;
	/** Space key of the page the palette opened on, for bare numbers ("42" means CURRENT-42). */
	currentKey?: string;
}

export function actions(src: Pick<PaletteSources, 'shortcutsOn'>): PaletteEntry[] {
	return [
		{ id: 'a:create', group: 'Actions', label: 'Create work item', hint: 'c', action: 'create' },
		{ id: 'a:foryou', group: 'Actions', label: 'Go to For you', href: '/for-you' },
		{ id: 'a:spaces', group: 'Actions', label: 'Go to all spaces', href: '/spaces' },
		{ id: 'a:filters', group: 'Actions', label: 'Go to filters', href: '/filters' },
		{ id: 'a:search', group: 'Actions', label: 'Advanced search', href: '/search?mode=query' },
		{ id: 'a:account', group: 'Actions', label: 'Account settings', href: '/settings/account' },
		{ id: 'a:notifications', group: 'Actions', label: 'Notification settings', href: '/settings/notifications' },
		{ id: 'a:help', group: 'Actions', label: 'Keyboard shortcuts', hint: '?', action: 'shortcuts' },
		{ id: 'a:toggle', group: 'Actions', label: src.shortcutsOn ? 'Turn keyboard shortcuts off' : 'Turn keyboard shortcuts on', action: 'toggle-shortcuts' }
	];
}

/** Lower is better; null hides the entry. */
function score(label: string, q: string): number | null {
	const l = label.toLowerCase();
	if (!q) return 0;
	if (l.startsWith(q)) return 0;
	const i = l.indexOf(q);
	if (i >= 0) return 1 + i / 100;
	// every query word appears somewhere
	return q.split(/\s+/).every((w) => l.includes(w)) ? 3 : null;
}

export function paletteEntries(query: string, src: PaletteSources, limit = 12): PaletteEntry[] {
	const q = query.trim().toLowerCase();
	const out: { e: PaletteEntry; s: number }[] = [];
	// A work item key, or a bare number in the current space.
	const asKey = /^\d+$/.test(q) && src.currentKey ? `${src.currentKey}-${q}` : query.trim();
	const k = asKey ? parseKey(asKey) : null;
	if (k && src.spaces.some((s) => s.key.toUpperCase() === k.spaceKey)) {
		const key = asKey.toUpperCase();
		out.push({ e: { id: `k:${key}`, group: 'Work items', label: `Open ${key}`, href: `/browse/${key}` }, s: -1 });
	}
	for (const s of src.spaces) {
		const sc = Math.min(score(s.name, q) ?? 99, score(s.key, q) ?? 99);
		if (sc < 99) out.push({ e: { id: `s:${s.key}`, group: 'Spaces', label: s.name, hint: s.key, href: `/s/${s.key}/board` }, s: sc });
	}
	for (const f of src.filters) {
		const sc = score(f.name, q);
		if (sc !== null) out.push({ e: { id: `f:${f.id}`, group: 'Filters', label: f.name, href: f.href }, s: sc + 0.5 });
	}
	for (const a of actions(src)) {
		const sc = score(a.label, q);
		if (sc !== null) out.push({ e: a, s: sc + 0.2 });
	}
	const ranked = out.sort((a, b) => a.s - b.s).map((x) => x.e).slice(0, limit);
	if (q) ranked.push({ id: 'q:search', group: 'Search', label: `Search for "${query.trim()}"`, href: `/search?q=${encodeURIComponent(query.trim())}` });
	return ranked;
}
