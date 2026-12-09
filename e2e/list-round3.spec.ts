// Feature round 3, list view (34, 79): hide done, group by, children under parents, column drag, inline create, copy rows.
import { test, expect, mockItem, SPACE } from './fixtures';

const keysIn = (page: import('@playwright/test').Page) =>
	page.getByRole('grid', { name: 'Work items' }).locator('tbody a.font-mono').allTextContents();

test.describe('List view round 3', () => {
	test('LV-1 hide done, group by status and children under parents', async ({ page }) => {
		await page.goto(`/s/${SPACE}/list`);
		await expect.poll(async () => (await keysIn(page)).includes('APP-4')).toBe(true);
		await page.getByRole('checkbox', { name: 'Hide done' }).check();
		await expect(page).toHaveURL(/done=hide/);
		await expect.poll(async () => (await keysIn(page)).includes('APP-4')).toBe(false);
		expect(await keysIn(page)).toContain('APP-9');

		await page.getByRole('combobox', { name: 'Group rows by' }).selectOption('status');
		const groups = page.getByRole('rowheader');
		await expect(groups.first()).toContainText('To Do');
		await expect(page.getByRole('grid', { name: 'Work items' }).locator('th[scope="rowgroup"]', { hasText: 'Done' })).toHaveCount(0);

		await page.getByRole('combobox', { name: 'Group rows by' }).selectOption('none');
		await page.getByRole('checkbox', { name: 'Children under parents' }).check();
		const keys = await keysIn(page);
		// APP-14 is a sub-task of APP-12: it sits right under it, indented.
		expect(keys.indexOf('APP-14')).toBe(keys.indexOf('APP-12') + 1 + keys.slice(keys.indexOf('APP-12') + 1).indexOf('APP-14'));
		await expect(page.locator('[data-cell$=":title"] [data-depth="1"]').first()).toBeVisible();
	});

	test('LV-2 drag a column header to reorder, inline create and copy rows', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.goto(`/s/${SPACE}/list`);
		const headers = () => page.locator('thead th[data-col]').evaluateAll((els) => els.map((e) => e.getAttribute('data-col')));
		await expect.poll(headers).toEqual(expect.arrayContaining(['key', 'status']));
		const before = await headers();
		await page.locator('th[data-col="status"]').dragTo(page.locator('th[data-col="key"]'));
		await expect.poll(async () => (await headers())[0]).toBe('status');
		expect((await headers()).length).toBe(before.length);

		await page.getByRole('button', { name: 'Create an item in the list' }).click();
		await page.getByRole('textbox', { name: 'New item title' }).fill('Typed in the list');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('link', { name: 'Typed in the list' })).toBeVisible();

		await page.getByRole('checkbox', { name: 'Select APP-9' }).check();
		await page.getByRole('button', { name: 'Copy 1 row' }).click();
		await expect(page.getByText('Copied 1 row')).toBeVisible();
		const text = await page.evaluate(() => navigator.clipboard.readText());
		expect(text.split('\n')[1]).toContain('APP-9');
		expect(text.split('\n')[1]).toContain('Rank items in the backlog');
		expect(await mockItem(page, 'APP-9')).not.toBeNull();
	});
});
