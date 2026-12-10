// Cover colours and gradients from our own design tokens (no third-party images), for cards and the cover picker.
import { COVER_COLORS, COVER_GRADIENTS, type CoverColor } from '@boardapp/shared/cover';

const COLOR: Record<(typeof COVER_COLORS)[number], string> = {
	blue: 'var(--ba-type-task)',
	green: 'var(--ba-type-story)',
	purple: 'var(--ba-type-epic)',
	red: 'var(--ba-type-bug)',
	amber: 'var(--ba-warning)',
	teal: 'var(--ba-success)'
};
const GRADIENT: Record<(typeof COVER_GRADIENTS)[number], string> = {
	dawn: 'linear-gradient(135deg, var(--ba-warning), var(--ba-danger))',
	ocean: 'linear-gradient(135deg, var(--ba-accent), var(--ba-type-story))',
	dusk: 'linear-gradient(135deg, var(--ba-type-epic), var(--ba-accent))',
	meadow: 'linear-gradient(135deg, var(--ba-success), var(--ba-type-task))'
};

/** CSS `background` for a cover colour or gradient. */
export function coverBackground(c: CoverColor): string {
	return (COLOR as Record<string, string>)[c] ?? (GRADIENT as Record<string, string>)[c] ?? COLOR.blue;
}

export const COVER_NAMES: Record<CoverColor, string> = {
	blue: 'Blue',
	green: 'Green',
	purple: 'Purple',
	red: 'Red',
	amber: 'Amber',
	teal: 'Teal',
	dawn: 'Dawn gradient',
	ocean: 'Ocean gradient',
	dusk: 'Dusk gradient',
	meadow: 'Meadow gradient'
};
