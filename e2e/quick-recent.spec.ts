// Inventory 40: the default "Recently updated" quick filter (items updated in the last 24 hours), on the mock.
// Seed: APP-1, 6, 11, 16 and 21 were updated 2 hours ago, everything else 30 hours or more ago.
import { test, expect, gotoBoard, gotoBacklog, cardKeys, row, quickFilter } from './fixtures';

test.describe('Recently updated quick filter', () => {
	test('QR-1 board: shows only items updated in the last day, keeps it in the URL, and turns off', async ({ page }) => {
		await gotoBoard(page);
		const all = await cardKeys(page);
		expect(all.length).toBeGreaterThan(2);
		const button = page.getByRole('button', { name: 'Recently updated', exact: true });
		await expect(button).toHaveAttribute('aria-pressed', 'false');

		await button.click();
		await expect(button).toHaveAttribute('aria-pressed', 'true');
		await expect(page).toHaveURL(/[?&]recent=1/);
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-11', 'APP-6']);

		// A reload keeps it.
		await page.reload();
		await expect(await quickFilter(page, 'Recently updated')).toBeChecked();
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-11', 'APP-6']);

		await (await quickFilter(page, 'Recently updated')).click();
		await expect(page).not.toHaveURL(/[?&]recent=1/);
		await expect.poll(async () => (await cardKeys(page)).length).toBe(all.length);
	});

	test('QR-2 backlog: the same filter applies to the backlog list', async ({ page }) => {
		await gotoBacklog(page, '?recent=1');
		await expect(await quickFilter(page, 'Recently updated')).toBeChecked();
		for (const k of ['APP-6', 'APP-11', 'APP-16', 'APP-21']) await expect(row(page, k)).toBeVisible();
		for (const k of ['APP-7', 'APP-9', 'APP-17']) await expect(row(page, k)).toHaveCount(0);
	});
});
