/**
 * The card cover a person picked for an item, kept as one hidden marker line in the issue body (like web links),
 * so GitHub shows nothing and the choice travels with the issue:
 *
 *   <!-- boardapp:cover image 0f8e...-shot.png -->   an image attachment (its stored file name)
 *   <!-- boardapp:cover color blue -->               a colour or gradient from our own palette
 *   <!-- boardapp:cover none -->                     no cover, even when the item has image attachments
 *
 * Without a marker the card falls back to the first image attachment (the board's "Card covers" option).
 */

/** Plain colours: names map to our design tokens in the app (CardCover.svelte). */
export const COVER_COLORS = ['blue', 'green', 'purple', 'red', 'amber', 'teal'] as const;
/** Two-colour gradients from the same tokens. */
export const COVER_GRADIENTS = ['dawn', 'ocean', 'dusk', 'meadow'] as const;
export type CoverColor = (typeof COVER_COLORS)[number] | (typeof COVER_GRADIENTS)[number];

export type CoverChoice = { kind: 'image'; id: string } | { kind: 'color'; color: CoverColor } | { kind: 'none' };

const MARKER = /\n*<!-- boardapp:cover (image|color|none)(?: ([A-Za-z0-9._-]{1,200}))? -->\n*/;
const isColor = (c: string): c is CoverColor => (COVER_COLORS as readonly string[]).includes(c) || (COVER_GRADIENTS as readonly string[]).includes(c);

/** The cover marker in an issue body, or null when there is none (or it is malformed). */
export function parseCover(body: string | null | undefined): CoverChoice | null {
	const m = body ? MARKER.exec(body) : null;
	if (!m) return null;
	if (m[1] === 'none') return { kind: 'none' };
	const v = m[2];
	if (!v) return null;
	if (m[1] === 'image') return { kind: 'image', id: v };
	return isColor(v) ? { kind: 'color', color: v } : null;
}

/** The body without its cover marker. */
export function stripCover(body: string): string {
	return body.replace(MARKER, '\n\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
}

/** The body with `choice` as its cover marker (null removes the marker: back to the first image). */
export function withCover(body: string, choice: CoverChoice | null): string {
	const base = stripCover(body ?? '');
	if (!choice) return base;
	const line =
		choice.kind === 'none' ? '<!-- boardapp:cover none -->' : choice.kind === 'image' ? `<!-- boardapp:cover image ${choice.id} -->` : `<!-- boardapp:cover color ${choice.color} -->`;
	if (choice.kind === 'image' && !/^[A-Za-z0-9._-]{1,200}$/.test(choice.id)) throw new Error('Invalid attachment id');
	return `${base}${base ? '\n\n' : ''}${line}`;
}
