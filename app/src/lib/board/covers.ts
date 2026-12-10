// Card covers: the cover picked for an item (a hidden marker in its body, shared/src/cover.ts: an image attachment,
// a colour or gradient, or none), else its first image attachment. Read when its card scrolls into view
// (GET /items/:iid/attachments, which returns the marker too), at most MAX_PARALLEL at a time, kept for the session.
import type { Attachment } from '@boardapp/shared/attachments';
import type { CoverChoice, CoverColor } from '@boardapp/shared/cover';

/** What a card shows: an image or a colour. */
export type CoverView = { url: string; name: string } | { color: CoverColor };
type Att = Pick<Attachment, 'kind' | 'url' | 'name'> & { id?: string };

export const MAX_PARALLEL = 3;
/** A cover read is reused for this long (an upload in the item view clears it at once through `forgetCover`). */
export const COVER_TTL_MS = 30 * 60_000;

/** The cover of an item: the picked one (a missing picked image falls back), else the first image by upload order. */
export const coverOf = (list: Att[], choice: CoverChoice | null = null): CoverView | null => {
	if (choice?.kind === 'none') return null;
	if (choice?.kind === 'color') return { color: choice.color };
	const picked = choice?.kind === 'image' ? list.find((a) => a.id === choice.id && a.kind === 'image') : undefined;
	const img = picked ?? list.find((a) => a.kind === 'image');
	return img ? { url: img.url, name: img.name } : null;
};

/**
 * What a card does about its cover: a picked colour shows at once (the board's item list carries the choice), a
 * picked image is read from the attachments, and without a pick the first image is read only when the board's
 * automatic "Card covers" option is on. A picked "no cover" shows nothing.
 */
export function cardCoverMode(auto: boolean, picked: CoverChoice | null | undefined): { show: 'none' } | { show: 'color'; color: CoverColor } | { show: 'load' } {
	if (picked?.kind === 'none') return { show: 'none' };
	if (picked?.kind === 'color') return { show: 'color', color: picked.color };
	if (picked?.kind === 'image' || auto) return { show: 'load' };
	return { show: 'none' };
}

const urlOf = (c: CoverView | null) => (c && 'url' in c ? c.url : '');

type Entry = { cover: CoverView | null; at: number };
const memory = new Map<string, Entry>();
const KEY = 'boardapp.board.covers';
let loaded = false;

function restore() {
	if (loaded) return;
	loaded = true;
	try {
		const raw = sessionStorage.getItem(KEY);
		if (raw) for (const [k, v] of JSON.parse(raw) as [string, Entry][]) if (!urlOf(v.cover).startsWith('blob:')) memory.set(k, v);
	} catch {
		/* storage blocked */
	}
}
function save() {
	try {
		// blob: URLs (the mock) die with the page, so they are not stored.
		sessionStorage.setItem(KEY, JSON.stringify([...memory.entries()].filter(([, v]) => !urlOf(v.cover).startsWith('blob:')).slice(-500)));
	} catch {
		/* storage full or blocked */
	}
}

export function cachedCover(iid: string, now = Date.now()): Entry | undefined {
	restore();
	const e = memory.get(iid);
	return e && now - e.at < COVER_TTL_MS ? e : undefined;
}

const listeners = new Set<(iid: string) => void>();

/** Drops an item's cached cover (after an image upload or an attachment delete); mounted cards read it again. */
export function forgetCover(iid: string): void {
	restore();
	memory.delete(iid);
	save();
	for (const fn of listeners) fn(iid);
}

/** Calls `fn` with the item id whenever a cover is forgotten. Returns the unsubscribe function. */
export function onCoverForgotten(fn: (iid: string) => void): () => void {
	listeners.add(fn);
	return () => void listeners.delete(fn);
}

/* A small queue so a long board never fires dozens of requests at once. */
let running = 0;
const waiting: (() => void)[] = [];
const pending = new Map<string, Promise<Entry['cover']>>();

async function slot<T>(fn: () => Promise<T>): Promise<T> {
	if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
	running++;
	try {
		return await fn();
	} finally {
		running--;
		waiting.shift()?.();
	}
}

/** The item's cover, from the cache or one attachments read. Errors count as "no cover" for this session. */
export function loadCover(iid: string, read: (iid: string) => Promise<Att[] | { attachments: Att[]; cover?: CoverChoice | null }>): Promise<Entry['cover']> {
	const hit = cachedCover(iid);
	if (hit) return Promise.resolve(hit.cover);
	let p = pending.get(iid);
	if (!p) {
		p = slot(async () => {
			let cover: Entry['cover'] = null;
			try {
				const got = await read(iid);
				cover = Array.isArray(got) ? coverOf(got) : coverOf(got.attachments, got.cover ?? null);
			} catch {
				cover = null;
			}
			memory.set(iid, { cover, at: Date.now() });
			save();
			return cover;
		}).finally(() => pending.delete(iid));
		pending.set(iid, p);
	}
	return p;
}

/** For tests: the queue's state. */
export const coverQueue = () => ({ running, waiting: waiting.length });
export function resetCovers(): void {
	memory.clear();
	pending.clear();
	loaded = false;
}
