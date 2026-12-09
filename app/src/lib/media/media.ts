/**
 * Pure helpers for the MediaViewer: zoom math, time formatting, the keyboard map and download URLs.
 * No DOM access here, so all of it is unit tested (app/test/media.test.ts).
 */

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** Factor for one zoom step (buttons and + / - keys). */
export const ZOOM_STEP = 1.25;

export type MediaKind = 'image' | 'video' | 'pdf' | 'file';

/** One entry in the viewer's list. */
export interface MediaEntry {
	id: string;
	name: string;
	url: string;
	kind: MediaKind;
	size?: number;
	type?: string;
	/** Where "Open in a new tab" goes (defaults to `url`). */
	openUrl?: string;
}

export interface View {
	/** Scale relative to the image's natural size (1 = 100%). */
	scale: number;
	/** Translation in screen pixels of the image center from the stage center. */
	x: number;
	y: number;
}

export const clampZoom = (s: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));

/** Scale that fits the image inside the stage (never above 100%: small images stay sharp). */
export function fitScale(natW: number, natH: number, stageW: number, stageH: number): number {
	if (natW <= 0 || natH <= 0 || stageW <= 0 || stageH <= 0) return 1;
	return clampZoom(Math.min(1, stageW / natW, stageH / natH));
}

/**
 * Zoom to `next` keeping the point under (px, py) still. (px, py) is relative to the stage center, in screen pixels.
 * The image point under the pointer is (p - t) / s; after zooming it must stay at p: t' = p - (p - t) * s' / s.
 */
export function zoomAt(v: View, next: number, px = 0, py = 0): View {
	const scale = clampZoom(next);
	const k = scale / v.scale;
	return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** Keeps a panned image from leaving the stage: when it is larger than the stage, an edge may not come inside. */
export function clampPan(v: View, natW: number, natH: number, stageW: number, stageH: number): View {
	const lim = (img: number, stage: number, t: number) => {
		const max = Math.max(0, (img - stage) / 2);
		return Math.min(max, Math.max(-max, t));
	};
	return { scale: v.scale, x: lim(natW * v.scale, stageW, v.x), y: lim(natH * v.scale, stageH, v.y) };
}

/** Next zoom step in (+1) or out (-1), snapping to 100% when the step crosses it. */
export function stepZoom(scale: number, dir: 1 | -1): number {
	const next = dir > 0 ? scale * ZOOM_STEP : scale / ZOOM_STEP;
	if ((scale < 1 && next > 1) || (scale > 1 && next < 1)) return 1;
	return clampZoom(next);
}

/** Wheel delta (Ctrl/Cmd + wheel, trackpad pinch) to a zoom factor. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
	const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
	return Math.exp(-Math.max(-100, Math.min(100, px)) * 0.01);
}

export const zoomLabel = (scale: number) => `${Math.round(scale * 100)}%`;

/** 75 -> "1:15", 3725 -> "1:02:05"; anything invalid -> "0:00". */
export function formatTime(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
	const t = Math.floor(seconds);
	const h = Math.floor(t / 3600);
	const m = Math.floor((t % 3600) / 60);
	const s = String(t % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export type MediaAction =
	| { type: 'close' }
	| { type: 'prev' }
	| { type: 'next' }
	| { type: 'zoomIn' }
	| { type: 'zoomOut' }
	| { type: 'fit' }
	| { type: 'actual' }
	| { type: 'togglePlay' }
	| { type: 'seek'; by: number }
	| { type: 'mute' }
	| { type: 'fullscreen' }
	| { type: 'volume'; by: number };

export interface KeyLike {
	key: string;
	shiftKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
	altKey?: boolean;
}

/**
 * Keyboard map. Images: arrows navigate, + - 0 1 zoom. Videos: Space/K play, Left/Right 5 s, J/L 10 s,
 * Shift + arrows navigate, M mute, F fullscreen, Up/Down volume. Esc closes everywhere.
 */
export function keyAction(e: KeyLike, kind: MediaKind): MediaAction | null {
	if (e.ctrlKey || e.metaKey || e.altKey) return null;
	const k = e.key;
	if (k === 'Escape') return { type: 'close' };
	if (kind === 'video') {
		if (e.shiftKey && k === 'ArrowLeft') return { type: 'prev' };
		if (e.shiftKey && k === 'ArrowRight') return { type: 'next' };
		switch (k.length === 1 ? k.toLowerCase() : k) {
			case ' ':
			case 'k':
				return { type: 'togglePlay' };
			case 'ArrowLeft':
				return { type: 'seek', by: -5 };
			case 'ArrowRight':
				return { type: 'seek', by: 5 };
			case 'j':
				return { type: 'seek', by: -10 };
			case 'l':
				return { type: 'seek', by: 10 };
			case 'm':
				return { type: 'mute' };
			case 'f':
				return { type: 'fullscreen' };
			case 'ArrowUp':
				return { type: 'volume', by: 0.1 };
			case 'ArrowDown':
				return { type: 'volume', by: -0.1 };
		}
		return null;
	}
	if (k === 'ArrowLeft') return { type: 'prev' };
	if (k === 'ArrowRight') return { type: 'next' };
	if (kind === 'image') {
		if (k === '+' || k === '=') return { type: 'zoomIn' };
		if (k === '-' || k === '_') return { type: 'zoomOut' };
		if (k === '0') return { type: 'fit' };
		if (k === '1') return { type: 'actual' };
	}
	return null;
}

/** Download URL: our proxy gets `download=1` (Content-Disposition attachment); blob: and other URLs stay as they are. */
export function downloadUrl(url: string): string {
	if (!/^\/api\/attachments\//.test(url)) return url;
	const [path, hash = ''] = url.split('#');
	const u = path!.includes('?') ? `${path}&download=1` : `${path}?download=1`;
	return hash ? `${u}#${hash}` : u;
}

/** Media kind from a MIME type or a file name. */
export function kindOf(type: string | undefined, name = ''): MediaKind {
	const t = (type ?? '').toLowerCase();
	const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
	if (t.startsWith('image/') || /^(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(ext)) return 'image';
	if (t.startsWith('video/') || /^(mp4|webm|mov|m4v|ogv)$/.test(ext)) return 'video';
	if (t === 'application/pdf' || ext === 'pdf') return 'pdf';
	return 'file';
}

/** Index of the entry whose URL matches `src` (absolute or relative), or -1. */
export function indexOfUrl(list: MediaEntry[], src: string, base = 'http://x.invalid'): number {
	const norm = (u: string) => {
		try {
			const p = new URL(u, base);
			p.searchParams.delete('download');
			return p.href;
		} catch {
			return u;
		}
	};
	const n = norm(src);
	return list.findIndex((e) => norm(e.url) === n);
}

/** Wraps an index into [0, len). */
export const wrap = (i: number, len: number) => (len ? ((i % len) + len) % len : 0);
