// The MediaViewer (app/src/lib/media): images zoom and pan, videos use our own controls, download links,
// navigation, and opening from a description. Mock mode keeps uploads in memory as blob: URLs.
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, SPACE } from './fixtures';

const FIX = fileURLToPath(new URL('./fixtures/media/', import.meta.url));
const PNG = `${FIX}large.png`;
const MP4 = `${FIX}sample.mp4`;

async function openItem(page: Page, n = 12) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
	const list = page.getByTestId('attachment-list');
	await expect(list).toContainText(/No attachments yet/);
	return list;
}

const scaleOf = (page: Page) => page.getByTestId('media-image').evaluate((el) => Number(el.getAttribute('data-scale')));
const zoomText = (page: Page) => page.getByTestId('media-zoom').innerText();

test.describe('media viewer', () => {
	test('MV-1 image: zoom with buttons and keys, pan, fit and 100%, download link, Esc closes', async ({ page }) => {
		const list = await openItem(page);
		await page.getByTestId('attach-input').setInputFiles(PNG);
		const thumb = list.getByRole('button', { name: 'Open large.png' });
		await thumb.click();
		const mv = page.getByTestId('media-viewer');
		await expect(mv).toBeVisible();
		await expect(mv.getByTestId('media-name')).toHaveText('large.png');
		const img = mv.getByTestId('media-image');
		await expect(img).toBeVisible();

		// Fit: 1600x1000 in a smaller stage is below 100%.
		await expect.poll(() => scaleOf(page)).toBeLessThan(1);
		const fit = await scaleOf(page);

		await mv.getByRole('button', { name: 'Zoom in' }).click();
		await expect.poll(() => scaleOf(page)).toBeGreaterThan(fit);
		const afterIn = await scaleOf(page);
		await mv.getByRole('button', { name: 'Zoom out' }).click();
		await expect.poll(() => scaleOf(page)).toBeLessThan(afterIn);

		await page.keyboard.press('1');
		await expect.poll(() => zoomText(page)).toBe('100%');
		await page.keyboard.press('+');
		await expect.poll(() => zoomText(page)).toBe('125%');
		await page.keyboard.press('-');
		await expect.poll(() => zoomText(page)).toBe('100%');
		await page.keyboard.press('0');
		await expect.poll(() => scaleOf(page)).toBeCloseTo(fit, 3);

		// Actual size button, then pan by dragging.
		await mv.getByRole('button', { name: 'Actual size' }).click();
		await expect.poll(() => zoomText(page)).toBe('100%');
		await expect(mv.getByTestId('media-stage')).toHaveClass(/can-pan/);
		const before = await img.evaluate((el) => (el as HTMLElement).style.transform);
		const box = (await mv.getByTestId('media-stage').boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => img.evaluate((el) => (el as HTMLElement).style.transform)).not.toBe(before);

		// Clicking the percentage resets to fit.
		await mv.getByTestId('media-zoom').click();
		await expect.poll(() => scaleOf(page)).toBeCloseTo(fit, 3);
		// Double-click toggles 100%.
		await img.dblclick();
		await expect.poll(() => zoomText(page)).toBe('100%');

		const dl = mv.getByTestId('media-download');
		await expect(dl).toHaveAttribute('download', 'large.png');
		// Mock files are blob: URLs; the proxy URL gets download=1 (unit tested). Check the real helper output here too.
		const href = (await dl.getAttribute('href'))!;
		expect(href.startsWith('blob:') || /[?&]download=1/.test(href)).toBe(true);

		await page.keyboard.press('Escape');
		await expect(mv).toBeHidden();
		await expect(thumb).toBeFocused();
	});

	test('MV-2 video controls and navigation between two media', async ({ page }) => {
		const list = await openItem(page);
		await page.getByTestId('attach-input').setInputFiles(PNG);
		await expect(list.getByRole('button', { name: 'Open large.png' })).toBeVisible();
		await page.getByTestId('attach-input').setInputFiles(MP4);
		await list.getByRole('button', { name: 'Play sample.mp4' }).click();
		const mv = page.getByTestId('media-viewer');
		await expect(mv.getByTestId('media-position')).toHaveText('2 of 2');
		const video = mv.locator('[data-testid="media-video"] video');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 }).toBeGreaterThan(0);
		await expect(mv.getByTestId('video-time')).toContainText('/ 0:04');

		// Mute first so autoplay rules never block play().
		await mv.getByRole('button', { name: 'Mute' }).click();
		expect(await video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
		await mv.getByRole('button', { name: 'Play' }).click();
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
		await page.keyboard.press('k');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

		// Seek slider moves the time.
		await mv.getByRole('slider', { name: 'Seek' }).fill('3');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(2.5);
		await expect(mv.getByTestId('video-time')).toContainText('0:03 /');
		await page.keyboard.press('j');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(0.5);

		// Volume slider and unmute.
		await page.keyboard.press('m');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
		await mv.getByRole('slider', { name: 'Volume' }).fill('0.3');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.volume)).toBeCloseTo(0.3, 2);

		// Speed.
		await mv.getByRole('combobox', { name: 'Playback speed' }).selectOption('1.5');
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(1.5);

		// Navigate: Shift + Left while a video is shown, arrows on the image, then the strip.
		await mv.getByTestId('media-stage').hover();
		await page.keyboard.press('Shift+ArrowLeft');
		await expect(mv.getByTestId('media-position')).toHaveText('1 of 2');
		await expect(mv.getByTestId('media-image')).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(mv.getByTestId('media-position')).toHaveText('2 of 2');
		await mv.getByRole('button', { name: 'Previous' }).click();
		await expect(mv.getByTestId('media-name')).toHaveText('large.png');
		await mv.getByRole('button', { name: 'Show sample.mp4' }).click();
		await expect(mv.getByTestId('media-name')).toHaveText('sample.mp4');

		// Volume is remembered per browser.
		const saved = await page.evaluate(() => localStorage.getItem('boardapp.media.volume'));
		expect(JSON.parse(saved!).volume).toBeCloseTo(0.3, 2);
	});

	test('MV-3 an image in the description opens the viewer', async ({ page }) => {
		const list = await openItem(page);
		await page.getByTestId('attach-input').setInputFiles(PNG);
		const thumb = list.getByRole('button', { name: 'Open large.png' });
		await expect(thumb).toBeVisible();
		await thumb.hover();
		await list.getByRole('button', { name: 'Insert large.png into the description' }).click();
		const img = page.locator('.prose-body img').first();
		await expect(img).toBeVisible();
		await img.click();
		const mv = page.getByTestId('media-viewer');
		await expect(mv).toBeVisible();
		await expect(mv.getByTestId('media-name')).toHaveText('large.png');
		// The description stays in read mode (the click did not start editing).
		await page.keyboard.press('Escape');
		await expect(mv).toBeHidden();
		await expect(page.locator('.prose-body img').first()).toBeVisible();
	});
});
