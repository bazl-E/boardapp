// Resizable work item side panel (row 55): width per person, kept inside the window.

export const PANEL_MIN = 360;
export const PANEL_DEFAULT = 560;
/** The panel never takes more than this share of the window, so the board stays usable. */
export const PANEL_MAX_SHARE = 0.85;

export const panelWidthKey = (login: string) => `boardapp:panel-width:${login || 'anon'}`;

/** A width inside the limits for this window width. */
export function clampWidth(w: number, viewport: number): number {
	const max = Math.max(PANEL_MIN, Math.floor(viewport * PANEL_MAX_SHARE));
	if (Number.isNaN(w)) return Math.min(PANEL_DEFAULT, max);
	return Math.round(Math.min(max, Math.max(PANEL_MIN, w)));
}

/** A stored width, or null when nothing (or nonsense) is stored. */
export function loadWidth(raw: string | null | undefined): number | null {
	const n = Number(raw);
	return raw && Number.isFinite(n) && n > 0 ? n : null;
}

/** Keyboard resize on the handle: arrows by 16 px, Shift by 64 px, Home and End to the limits. Null for other keys. */
export function keyResize(key: string, shift: boolean, w: number, viewport: number): number | null {
	const step = shift ? 64 : 16;
	// The handle is on the panel's left edge: Left makes it wider.
	if (key === 'ArrowLeft') return clampWidth(w + step, viewport);
	if (key === 'ArrowRight') return clampWidth(w - step, viewport);
	if (key === 'Home') return clampWidth(PANEL_MIN, viewport);
	if (key === 'End') return clampWidth(viewport, viewport);
	return null;
}
