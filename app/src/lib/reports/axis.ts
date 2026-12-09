// Chart text that stays readable: SVG charts scale with their card, so text sizes are set in viewBox units that
// render at about 12.5 CSS pixels whatever the card width.

/** Font size in viewBox units for a chart `viewBoxWidth` wide drawn `clientWidth` pixels wide. */
export function axisFont(clientWidth: number, viewBoxWidth: number, px = 12.5): number {
	if (!clientWidth || clientWidth <= 0) return px;
	const k = Math.min(3, Math.max(0.5, viewBoxWidth / clientWidth));
	return Math.round(px * k * 10) / 10;
}

/** A label cut to `max` characters with an ellipsis; `full` says whether it was cut (then show a tooltip). */
export function fitLabel(label: string, max: number): { text: string; cut: boolean } {
	const m = Math.max(3, Math.floor(max));
	return label.length > m ? { text: label.slice(0, m - 1) + '…', cut: true } : { text: label, cut: false };
}

/** How many characters fit in `width` viewBox units at font size `fs` (average glyph about 0.58 em). */
export const charsFit = (width: number, fs: number): number => Math.max(3, Math.floor(width / (fs * 0.58)));

/** Show every n-th x label so labels about `labelChars` wide never overlap. */
export function labelStep(count: number, plotWidth: number, fs: number, labelChars = 6): number {
	const each = fs * 0.58 * labelChars + fs; // label width plus a gap
	const fit = Math.max(1, Math.floor(plotWidth / each));
	return Math.max(1, Math.ceil(count / fit));
}
