// Card covers: the cover picked for an item (the space settings' covers map, shared/src/cover.ts: an image
// attachment, a colour or gradient, or none), else its first image attachment. Read when its card scrolls into view
// (GET /items/:iid/attachments) only when an image is needed, at most MAX_PARALLEL at a time, kept for the session.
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

/** Cache key: the item, plus the picked image when there is one (a new pick reads again). */
const keyOf = (iid: string, picked?: CoverChoice | null) => (picked?.kind === 'image' ? `${iid}#${picked.id}` : iid);

export function cachedCover(iid: string, now = Date.now(), picked: CoverChoice | null = null): Entry | undefined {
	restore();
	const e = memory.get(keyOf(iid, picked));
	return e && now - e.at < COVER_TTL_MS ? e : undefined;
}

const listeners = new Set<(iid: string) => void>();

/** Drops an item's cached cover (after an image upload or an attachment delete); mounted cards read it again. */
export function forgetCover(iid: string): void {
	restore();
	for (const k of [...memory.keys()]) if (k === iid || k.startsWith(`${iid}#`)) memory.delete(k);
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

/**
 * The item's image cover, from the cache or one attachments read: the picked image (from the space settings) when
 * it still exists, else the first image. Errors count as "no cover" for this session.
 */
export function loadCover(iid: string, read: (iid: string) => Promise<Att[] | { attachments: Att[] }>, picked: CoverChoice | null = null): Promise<Entry['cover']> {
	const key = keyOf(iid, picked);
	const hit = cachedCover(iid, Date.now(), picked);
	if (hit) return Promise.resolve(hit.cover);
	let p = pending.get(key);
	if (!p) {
		p = slot(async () => {
			let cover: Entry['cover'] = null;
			try {
				const got = await read(iid);
				cover = coverOf(Array.isArray(got) ? got : got.attachments, picked);
			} catch {
				cover = null;
			}
			memory.set(key, { cover, at: Date.now() });
			save();
			return cover;
		}).finally(() => pending.delete(key));
		pending.set(key, p);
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
