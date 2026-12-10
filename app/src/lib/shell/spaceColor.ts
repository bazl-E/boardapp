// Space colour (config `color`, Space settings > Details and the space menu): a soft tint behind the space badge.
export const SPACE_COLORS = ['blue', 'green', 'teal', 'purple', 'pink', 'red', 'orange', 'yellow', 'gray'] as const;

/** Background for a space badge: the colour mixed into transparency (works on light and dark themes). Undefined for none or unknown. */
export function spaceTint(color: string | undefined, percent = 30): string | undefined {
	if (!color || !(SPACE_COLORS as readonly string[]).includes(color)) return undefined;
	return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}
