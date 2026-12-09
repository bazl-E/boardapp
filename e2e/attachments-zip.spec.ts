// Download all: every attachment of a work item in one zip, built in the browser (mock files are blob: URLs, read
// straight from the mock store, since the CSP does not allow fetching blob: URLs).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, SPACE } from './fixtures';

const MEDIA = fileURLToPath(new URL('./fixtures/media/', import.meta.url));

/** Names and bytes of a zip's stored entries, read from its central directory. */
function readZip(buf: Buffer): Map<string, Buffer> {
	const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	const count = buf.readUInt16LE(end + 10);
	let p = buf.readUInt32LE(end + 16);
	const out = new Map<string, Buffer>();
	for (let i = 0; i < count; i++) {
		expect(buf.readUInt32LE(p)).toBe(0x02014b50);
		const method = buf.readUInt16LE(p + 10);
		const size = buf.readUInt32LE(p + 20);
		const nameLen = buf.readUInt16LE(p + 28);
		const extraLen = buf.readUInt16LE(p + 30);
		const commentLen = buf.readUInt16LE(p + 32);
		const local = buf.readUInt32LE(p + 42);
		const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
		const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		out.set(name, method === 0 ? buf.subarray(data, data + size) : Buffer.alloc(0));
		p += 46 + nameLen + extraLen + commentLen;
	}
	return out;
}

async function openItem(page: Page, n = 12) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
	return page.getByTestId('attachment-list');
}

test.describe('attachments zip', () => {
	test('ZIP-1 download all: one zip named after the item, holding both files', async ({ page }) => {
		const list = await openItem(page);
		const input = page.getByTestId('attach-input');
		await input.setInputFiles(`${MEDIA}large.png`);
		await expect(list.getByRole('button', { name: 'Open large.png' })).toBeVisible();
		// One attachment: nothing to bundle, no button.
		await expect(list.getByRole('button', { name: /^Download all/ })).toHaveCount(0);

		await input.setInputFiles(`${MEDIA}sample.mp4`);
		const button = list.getByRole('button', { name: 'Download all 2 attachments as a zip' });
		await expect(button).toHaveText(/Download all \(2\)/);
		const download = page.waitForEvent('download');
		await button.click();
		const file = await download;
		expect(file.suggestedFilename()).toBe('APP-12-attachments.zip');
		const zip = readZip(readFileSync((await file.path())!));
		expect([...zip.keys()].sort()).toEqual(['large.png', 'sample.mp4']);
		expect(zip.get('large.png')!.equals(readFileSync(`${MEDIA}large.png`))).toBe(true);
		expect(zip.get('sample.mp4')!.equals(readFileSync(`${MEDIA}sample.mp4`))).toBe(true);
	});

	test('ZIP-2 a file that cannot be fetched is skipped and listed in failed-files.txt', async ({ page }) => {
		const list = await openItem(page);
		const input = page.getByTestId('attach-input');
		await input.setInputFiles([`${MEDIA}large.png`, `${MEDIA}sample.mp4`]);
		await expect(list.getByRole('button', { name: /^Download all 2/ })).toBeVisible();
		// Make the image unavailable in the mock store (its bytes are gone, so the zip skips it).
		await page.evaluate(() => {
			const store = (window as unknown as { __mock: { attachments: { files: Map<string, Blob>; byItem: Map<string, { name: string; url: string }[]> } } }).__mock.attachments;
			for (const list of store.byItem.values()) for (const a of list) if (a.name.endsWith('large.png')) store.files.delete(a.url);
		});
		const download = page.waitForEvent('download');
		await list.getByRole('button', { name: /^Download all 2/ }).click();
		const zip = readZip(readFileSync((await (await download).path())!));
		expect([...zip.keys()].sort()).toEqual(['failed-files.txt', 'sample.mp4']);
		await expect(page.getByText(/1 file was skipped/)).toBeVisible();
	});
});
