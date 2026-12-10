/**
 * Card covers people pick for items, kept in the space settings (`SpaceConfig.covers`): issue node id to one short
 * string, so the board reads every cover with the space and no issue body is fetched for it.
 *
 *   "i:0f8e...-shot.png"   an image attachment (its stored file name)
 *   "blue", "dusk"         a colour or gradient from our own palette
 *   "-"                    no cover, even when the item has image attachments
 *
 * An item without an entry falls back to its first image attachment when the board's "Card covers" option is on.
 * At most MAX_COVERS entries; writes drop entries of items that left the space.
 *
 * Covers were briefly kept as a hidden marker line in the issue body. Those markers are no longer read; saving a
 * body removes one if it is still there (`stripCover`).
 */

/** Plain colours: names map to our design tokens in the app (CardCover.svelte). */
export const COVER_COLORS = ['blue', 'green', 'purple', 'red', 'amber', 'teal'] as const;
/** Two-colour gradients from the same tokens. */
export const COVER_GRADIENTS = ['dawn', 'ocean', 'dusk', 'meadow'] as const;
export type CoverColor = (typeof COVER_COLORS)[number] | (typeof COVER_GRADIENTS)[number];

export type CoverChoice = { kind: 'image'; id: string } | { kind: 'color'; color: CoverColor } | { kind: 'none' };

/** The most covers a space keeps (README size). */
export const MAX_COVERS = 300;
/** Attachment file names allowed in a cover (our stored names). */
export const COVER_FILE_RE = /^[A-Za-z0-9._-]{1,200}$/;
/** One stored entry. */
export const COVER_VALUE_RE = /^(?:-|i:[A-Za-z0-9._-]{1,200}|[a-z]{3,12})$/;

const isColor = (c: string): c is CoverColor => (COVER_COLORS as readonly string[]).includes(c) || (COVER_GRADIENTS as readonly string[]).includes(c);

/** The stored string for a cover. */
export function encodeCover(c: CoverChoice): string {
	if (c.kind === 'none') return '-';
	if (c.kind === 'color') return c.color;
	if (!COVER_FILE_RE.test(c.id)) throw new Error('Invalid attachment id');
	return `i:${c.id}`;
}

/** The cover a stored string stands for, or null when it is not a valid one. */
export function decodeCover(s: string | null | undefined): CoverChoice | null {
	if (!s) return null;
	if (s === '-') return { kind: 'none' };
	if (s.startsWith('i:')) {
		const id = s.slice(2);
		return COVER_FILE_RE.test(id) ? { kind: 'image', id } : null;
	}
	return isColor(s) ? { kind: 'color', color: s } : null;
}

/** The cover picked for an item, from the space settings' map. */
export function coverFor(covers: Record<string, string> | undefined, iid: string): CoverChoice | null {
	return decodeCover(covers?.[iid]);
}

export class CoverMapFull extends Error {
	constructor() {
		super(`This space already keeps ${MAX_COVERS} picked covers, the most it can hold. Remove a cover from another card first.`);
	}
}

/**
 * The covers map with one item's entry set (or removed, for null). Entries of items `gone` reports as no longer in
 * the space are dropped first. A new entry in a full map throws CoverMapFull; changing or removing never does.
 */
export function setCoverEntry(covers: Record<string, string> | undefined, iid: string, choice: CoverChoice | null, gone: (id: string) => boolean = () => false): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [id, v] of Object.entries(covers ?? {})) if (id !== iid && !gone(id) && COVER_VALUE_RE.test(v)) out[id] = v;
	if (choice) {
		if (Object.keys(out).length >= MAX_COVERS) throw new CoverMapFull();
		out[iid] = encodeCover(choice);
	}
	return out;
}

const MARKER = /\n*<!-- boardapp:cover (image|color|none)(?: ([A-Za-z0-9._-]{1,200}))? -->\n*/;

/** Whether a body still carries an old cover marker. */
export function hasCoverMarker(body: string | null | undefined): boolean {
	return !!body && MARKER.test(body);
}

/** The body without an old cover marker (saving a body removes it so nothing stale stays). */
export function stripCover(body: string): string {
	if (!MARKER.test(body)) return body;
	return body.replace(MARKER, '\n\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
}
