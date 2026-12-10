// Wave 5 batch G, item layout (mock, row 54): open work items in the side panel (default) or a centered dialog over
// a dimmed page. The choice is per person and survives a reload; Escape and the backdrop close the dialog, focus
// stays inside it, and the URL works as with the panel. Board, backlog and list all follow it.
import type { Page } from '@playwright/test';
import { card, expect, gotoBacklog, gotoBoard, panel, row, test } from './fixtures';

const dialog = (page: Page, key: string) => page.getByRole('dialog', { name: `${key} details` });

async function chooseLayout(page: Page, scope: ReturnType<Page['getByRole']>, label: 'Side panel' | 'Centered dialog') {
	await scope.getByRole('button', { name: 'Item layout' }).click();
	await page.getByRole('menuitemradio', { name: label }).click();
}

async function waitLoaded(scope: ReturnType<Page['getByRole']>) {
	await expect(scope.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item layout', () => {
	test('W5G-L1 switch to the centered dialog: backdrop, Escape, URL, focus trap, kept after a reload', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await waitLoaded(p);
		await expect(page).toHaveURL(/item=7$/);
		await chooseLayout(page, p, 'Centered dialog');

		const d = dialog(page, 'APP-7');
		await expect(d).toBeVisible();
		await expect(d).toHaveAttribute('aria-modal', 'true');
		await expect(panel(page, 'APP-7')).toHaveCount(0);
		await expect(page.getByTestId('item-backdrop')).toBeVisible();
		await expect(page).toHaveURL(/item=7$/);

		// Focus stays inside the dialog.
		for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
		expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
		for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+Tab');
		expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);

		// Escape closes it and clears the URL.
		await page.keyboard.press('Escape');
		await expect(d).toBeHidden();
		await expect(page).not.toHaveURL(/item=/);

		// The choice is kept: the next item opens in the dialog, also after a reload, and the backdrop closes it.
		await page.reload();
		await expect(card(page, 'APP-9')).toBeVisible();
		await card(page, 'APP-9').click();
		await waitLoaded(dialog(page, 'APP-9'));
		await page.getByTestId('item-backdrop').click({ position: { x: 10, y: 10 } });
		await expect(dialog(page, 'APP-9')).toBeHidden();
		await expect(page).not.toHaveURL(/item=/);

		// A link with ?item= opens straight into the dialog.
		await page.goto(page.url().replace(/\?.*$/, '') + '?item=7');
		await waitLoaded(dialog(page, 'APP-7'));
	});

	test('W5G-L3 at 375 px the dialog fills the screen without a sideways scroll', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 740 });
		await page.goto('/s/APP/board?item=7');
		const p = panel(page, 'APP-7');
		await waitLoaded(p);
		await chooseLayout(page, p, 'Centered dialog');
		const d = dialog(page, 'APP-7');
		await waitLoaded(d);
		// Poll: the dialog scales in with the modal motion.
		await expect.poll(async () => Math.round((await d.boundingBox())!.width)).toBe(await page.evaluate(() => document.documentElement.clientWidth));
		expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
		await d.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(d).toBeHidden();
	});

	test('W5G-L2 backlog and list follow the choice; back to the side panel', async ({ page }) => {
		await gotoBacklog(page);
		await row(page, 'APP-19').click();
		const p = panel(page, 'APP-19');
		await waitLoaded(p);
		await chooseLayout(page, p, 'Centered dialog');
		await waitLoaded(dialog(page, 'APP-19'));
		await page.keyboard.press('Escape');
		await expect(dialog(page, 'APP-19')).toBeHidden();

		await page.goto('/s/APP/list');
		await page.getByTestId('list-row').filter({ hasText: 'APP-7' }).getByRole('link', { name: 'APP-7', exact: true }).click();
		const d = dialog(page, 'APP-7');
		await waitLoaded(d);

		// Back to the side panel from the dialog's own menu.
		await chooseLayout(page, d, 'Side panel');
		await waitLoaded(panel(page, 'APP-7'));
		await expect(page.getByTestId('item-backdrop')).toHaveCount(0);
	});
});
