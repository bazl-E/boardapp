import { describe, expect, it } from 'vitest';
import { clampPan, clampZoom, downloadUrl, fitScale, formatTime, indexOfUrl, keyAction, kindOf, stepZoom, wheelFactor, wrap, zoomAt, zoomLabel } from '../src/lib/media/media';

describe('zoom math', () => {
	it('fits inside the stage without upscaling', () => {
		expect(fitScale(1600, 1000, 800, 800)).toBe(0.5);
		expect(fitScale(1600, 1000, 1600, 500)).toBe(0.5);
		expect(fitScale(100, 100, 800, 800)).toBe(1);
		expect(fitScale(0, 0, 800, 800)).toBe(1);
		expect(fitScale(100000, 100, 800, 800)).toBe(0.1);
	});
	it('clamps to 10% to 800%', () => {
		expect(clampZoom(0.01)).toBe(0.1);
		expect(clampZoom(20)).toBe(8);
		expect(clampZoom(2)).toBe(2);
	});
	it('keeps the anchor point still', () => {
		const v = { scale: 1, x: 10, y: -20 };
		const p = { x: 100, y: 50 };
		const n = zoomAt(v, 2, p.x, p.y);
		// The image point under the pointer before and after must be the same.
		const before = { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale };
		const after = { x: (p.x - n.x) / n.scale, y: (p.y - n.y) / n.scale };
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
		expect(zoomAt({ scale: 1, x: 0, y: 0 }, 2)).toEqual({ scale: 2, x: 0, y: 0 });
	});
	it('clamps the zoom inside zoomAt', () => {
		expect(zoomAt({ scale: 4, x: 0, y: 0 }, 100).scale).toBe(8);
	});
	it('steps and snaps at 100%', () => {
		expect(stepZoom(1, 1)).toBe(1.25);
		expect(stepZoom(0.9, 1)).toBe(1);
		expect(stepZoom(1.1, -1)).toBe(1);
		expect(stepZoom(8, 1)).toBe(8);
		expect(stepZoom(0.1, -1)).toBe(0.1);
	});
	it('limits panning to the image edges', () => {
		expect(clampPan({ scale: 1, x: 500, y: -500 }, 1600, 1000, 800, 800)).toEqual({ scale: 1, x: 400, y: -100 });
		expect(clampPan({ scale: 0.25, x: 50, y: 50 }, 1600, 1000, 800, 800)).toEqual({ scale: 0.25, x: 0, y: 0 });
	});
	it('wheel zooms in on negative delta', () => {
		expect(wheelFactor(-100)).toBeGreaterThan(1);
		expect(wheelFactor(100)).toBeLessThan(1);
		expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-48));
		expect(zoomLabel(1.234)).toBe('123%');
	});
});

describe('time', () => {
	it('formats', () => {
		expect(formatTime(0)).toBe('0:00');
		expect(formatTime(4.9)).toBe('0:04');
		expect(formatTime(75)).toBe('1:15');
		expect(formatTime(3725)).toBe('1:02:05');
		expect(formatTime(NaN)).toBe('0:00');
		expect(formatTime(Infinity)).toBe('0:00');
		expect(formatTime(-3)).toBe('0:00');
	});
});

describe('keyboard map', () => {
	it('images', () => {
		expect(keyAction({ key: '+' }, 'image')).toEqual({ type: 'zoomIn' });
		expect(keyAction({ key: '=' }, 'image')).toEqual({ type: 'zoomIn' });
		expect(keyAction({ key: '-' }, 'image')).toEqual({ type: 'zoomOut' });
		expect(keyAction({ key: '0' }, 'image')).toEqual({ type: 'fit' });
		expect(keyAction({ key: '1' }, 'image')).toEqual({ type: 'actual' });
		expect(keyAction({ key: 'ArrowRight' }, 'image')).toEqual({ type: 'next' });
		expect(keyAction({ key: 'ArrowLeft' }, 'image')).toEqual({ type: 'prev' });
		expect(keyAction({ key: 'Escape' }, 'image')).toEqual({ type: 'close' });
		expect(keyAction({ key: '+', ctrlKey: true }, 'image')).toBeNull();
		expect(keyAction({ key: 'k' }, 'image')).toBeNull();
	});
	it('videos', () => {
		expect(keyAction({ key: ' ' }, 'video')).toEqual({ type: 'togglePlay' });
		expect(keyAction({ key: 'K' }, 'video')).toEqual({ type: 'togglePlay' });
		expect(keyAction({ key: 'ArrowLeft' }, 'video')).toEqual({ type: 'seek', by: -5 });
		expect(keyAction({ key: 'ArrowRight' }, 'video')).toEqual({ type: 'seek', by: 5 });
		expect(keyAction({ key: 'j' }, 'video')).toEqual({ type: 'seek', by: -10 });
		expect(keyAction({ key: 'l' }, 'video')).toEqual({ type: 'seek', by: 10 });
		expect(keyAction({ key: 'ArrowRight', shiftKey: true }, 'video')).toEqual({ type: 'next' });
		expect(keyAction({ key: 'ArrowLeft', shiftKey: true }, 'video')).toEqual({ type: 'prev' });
		expect(keyAction({ key: 'm' }, 'video')).toEqual({ type: 'mute' });
		expect(keyAction({ key: 'f' }, 'video')).toEqual({ type: 'fullscreen' });
		expect(keyAction({ key: '+' }, 'video')).toBeNull();
	});
	it('other files only navigate and close', () => {
		expect(keyAction({ key: 'ArrowRight' }, 'file')).toEqual({ type: 'next' });
		expect(keyAction({ key: '+' }, 'pdf')).toBeNull();
	});
});

describe('urls', () => {
	it('adds download=1 to proxy URLs only', () => {
		expect(downloadUrl('/api/attachments/a/b/7/x-shot.png')).toBe('/api/attachments/a/b/7/x-shot.png?download=1');
		expect(downloadUrl('/api/attachments/a/b/7/x.png?v=2')).toBe('/api/attachments/a/b/7/x.png?v=2&download=1');
		expect(downloadUrl('blob:http://localhost/abc')).toBe('blob:http://localhost/abc');
		expect(downloadUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
	});
	it('finds entries by URL and kinds', () => {
		const list = [{ id: '1', name: 'a.png', url: '/api/attachments/a/b/7/a.png', kind: 'image' as const }];
		expect(indexOfUrl(list, 'http://x.invalid/api/attachments/a/b/7/a.png')).toBe(0);
		expect(indexOfUrl(list, '/other.png')).toBe(-1);
		expect(kindOf('image/png')).toBe('image');
		expect(kindOf(undefined, 'clip.MP4')).toBe('video');
		expect(kindOf('application/pdf')).toBe('pdf');
		expect(kindOf('application/zip', 'x.zip')).toBe('file');
		expect(wrap(-1, 3)).toBe(2);
		expect(wrap(3, 3)).toBe(0);
	});
});
