// Attachments and share links wired into the work item view (mock mode keeps files in memory as blob: URLs).
import type { Page } from '@playwright/test';
import { test, expect, confirmDialog, gotoBoard, SPACE } from './fixtures';

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function openPage(page: Page, n = 12) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
	const list = page.getByTestId('attachment-list');
	await expect(list).toContainText(/No attachments yet/);
	return list;
}

/** Builds files inside the page and fires a drag-and-drop or paste with them. */
async function dispatchFiles(page: Page, selector: string, kind: 'drop' | 'paste', files: { name: string; type: string; b64: string }[]) {
	await page.evaluate(
		({ selector, kind, files }) => {
			const el = document.querySelector(selector)!;
			const dt = new DataTransfer();
			for (const f of files) {
				const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
				dt.items.add(new File([bytes], f.name, { type: f.type }));
			}
			if (kind === 'paste') {
				(el as HTMLElement).focus();
				el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
			} else {
				for (const t of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
			}
		},
		{ selector, kind, files }
	);
}

/** A short WebM made in the page with MediaRecorder, as base64. */
async function makeVideo(page: Page): Promise<string> {
	return page.evaluate(async () => {
		const c = document.createElement('canvas');
		c.width = 64;
		c.height = 48;
		const g = c.getContext('2d')!;
		const rec = new MediaRecorder(c.captureStream(10), { mimeType: 'video/webm' });
		const chunks: Blob[] = [];
		rec.ondataavailable = (e) => chunks.push(e.data);
		const done = new Promise((r) => (rec.onstop = r));
		rec.start();
		for (let i = 0; i < 12; i++) {
			g.fillStyle = `hsl(${i * 30} 80% 50%)`;
			g.fillRect(0, 0, 64, 48);
			await new Promise((r) => setTimeout(r, 60));
		}
		rec.stop();
		await done;
		const buf = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
		let s = '';
		for (const b of buf) s += String.fromCharCode(b);
		return btoa(s);
	});
}

test.describe('attachments in the item view', () => {
	test('AT-1 attach by the file picker, open the image, delete it', async ({ page }) => {
		const list = await openPage(page);
		await page.getByTestId('attach-input').setInputFiles([{ name: 'screen.png', mimeType: 'image/png', buffer: PNG }]);
		await expect(list.getByRole('button', { name: 'Open screen.png' })).toBeVisible();
		await expect(list).toContainText('(1)');
		await list.getByRole('button', { name: 'Open screen.png' }).click();
		const box = page.getByTestId('media-viewer');
		await expect(box.getByRole('img', { name: 'screen.png' })).toBeVisible();
		await box.getByRole('button', { name: 'Close' }).click();
		await list.getByRole('button', { name: 'Open screen.png' }).hover();
		await list.getByRole('button', { name: 'Delete screen.png' }).click();
		const dlg = confirmDialog(page, 'Delete screen.png?');
		await expect(dlg).toContainText('Links to it in the description or comments will stop working.');
		// Cancel keeps it; Delete attachment removes it.
		await dlg.getByRole('button', { name: 'Cancel' }).click();
		await expect(dlg).toBeHidden();
		await expect(list.getByRole('button', { name: 'Open screen.png' })).toBeVisible();
		await list.getByRole('button', { name: 'Open screen.png' }).hover();
		await list.getByRole('button', { name: 'Delete screen.png' }).click();
		await dlg.getByRole('button', { name: 'Delete attachment' }).click();
		await expect(list).toContainText(/No attachments yet/);
	});

	test('AT-2 drag files anywhere on the item to upload them', async ({ page }) => {
		const list = await openPage(page);
		await dispatchFiles(page, '[data-testid="attachment-dropzone"]', 'drop', [
			{ name: 'a.png', type: 'image/png', b64: PNG.toString('base64') },
			{ name: 'notes.txt', type: 'text/plain', b64: Buffer.from('hello').toString('base64') }
		]);
		await expect(list.getByRole('button', { name: 'Open a.png' })).toBeVisible();
		await expect(list.getByRole('link', { name: /notes\.txt/ })).toBeVisible();
	});

	test('AT-3 paste an image into a comment: it uploads, inserts Markdown and shows inline', async ({ page }) => {
		const list = await openPage(page);
		const box = page.getByRole('textbox', { name: 'New comment' });
		await box.fill('Look at this:');
		await dispatchFiles(page, 'textarea[aria-label="New comment"]', 'paste', [{ name: 'shot.png', type: 'image/png', b64: PNG.toString('base64') }]);
		await expect(box).toHaveValue(/!\[shot\.png\]\(https:\/\/github\.com\/.+\)/);
		await expect(list.getByRole('button', { name: 'Open shot.png' })).toBeVisible();
		await page.getByRole('button', { name: 'Comment', exact: true }).click();
		const comment = page.getByRole('listitem').filter({ hasText: 'Look at this:' });
		const img = comment.getByRole('img', { name: 'shot.png' });
		await expect(img).toBeVisible();
		// Shown from the attachment's own URL (the proxy for real GitHub, a blob: URL in mock mode).
		await expect(img).toHaveAttribute('src', /^blob:/);
	});

	test('AT-4 an uploaded video plays in the media viewer', async ({ page }) => {
		const list = await openPage(page);
		const b64 = await makeVideo(page);
		await page.getByTestId('attach-input').setInputFiles([{ name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(b64, 'base64') }]);
		await list.getByRole('button', { name: 'Play clip.webm' }).click();
		const video = page.getByTestId('media-viewer').locator('video');
		await expect(video).toBeVisible();
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 }).toBeGreaterThan(0);
		await video.evaluate((v: HTMLVideoElement) => {
			v.muted = true;
			return v.play();
		});
		await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
	});

	test('AT-5 the create dialog uploads its attachments right after the item is created', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		const dlg = page.getByRole('dialog', { name: 'Create work item' });
		await dlg.getByRole('textbox', { name: /Summary/ }).fill('Item with a screenshot');
		await dlg.getByLabel('Attach files to the new item').setInputFiles([{ name: 'new.png', mimeType: 'image/png', buffer: PNG }]);
		await expect(dlg.getByTestId('create-attachments')).toContainText('new.png');
		await dlg.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText(/1 attachment added to APP-\d+/)).toBeVisible();
	});
});

test.describe('share menu', () => {
	test('SH-4 copies the /browse link, which opens the item; copy key works too', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openPage(page, 12);
		await page.getByRole('button', { name: 'Share APP-12' }).click();
		await page.getByRole('menuitem', { name: 'Copy link' }).click();
		const link = await page.evaluate(() => navigator.clipboard.readText());
		expect(link).toBe(new URL('/browse/APP-12', page.url()).href);
		await page.getByRole('button', { name: 'Share APP-12' }).click();
		await page.getByRole('menuitem', { name: 'Copy key' }).click();
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('APP-12');
		await page.goto('/spaces');
		await page.goto(link);
		await expect(page).toHaveURL(/\/s\/APP\/item\/12$/);
		await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
	});

	test('SH-5 the More actions menu copies the browse link too', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openPage(page, 12);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Copy link' }).click();
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(new URL('/browse/APP-12', page.url()).href);
	});
});
