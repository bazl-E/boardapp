// Board wave 2 on search and the board: the Filter popover's field pickers on search results, CSV export,
// bulk edit from results, and the board card right-click menu.
import { test, expect, gotoBoard, card, column, openFilter } from './fixtures';

test.describe('search and board wave 2', () => {
	test('SW-1 search: Filter popover field pickers narrow the results', async ({ page }) => {
		await page.goto('/search?q=APP');
		const results = page.getByRole('list').last();
		await expect(results.getByRole('listitem').first()).toBeVisible();
		const d = await openFilter(page);
		await d.getByRole('list', { name: 'Filter fields' }).getByRole('button', { name: 'Work type', exact: true }).click();
		await d.getByRole('checkbox', { name: 'Bug' }).check();
		await expect(page).toHaveURL(/type=Bug/);
		await expect(page).toHaveURL(/q=APP/);
		await expect(results.getByText('APP-7', { exact: true })).toBeVisible();
		await expect(results.getByText('APP-4', { exact: true })).toHaveCount(0);
	});

	test('SW-2 search: export the results to CSV', async ({ page }) => {
		await page.goto('/search?q=sign');
		await expect(page.getByText(/\d+ results/)).toBeVisible();
		const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
		expect(dl.suggestedFilename()).toMatch(/^search-\d{4}-\d{2}-\d{2}\.csv$/);
		const path = await dl.path();
		const text = (await import('node:fs')).readFileSync(path!, 'utf8');
		expect(text.split('\r\n')[0]).toBe('Key,Summary,Work type,Status,Assignee,Points,Sprint,Version,Labels,Updated,Space');
		expect(text).toContain('APP-');
	});

	test('SW-3 search: bulk edit from results', async ({ page }) => {
		await page.goto('/search?q=sign');
		const first = page.getByRole('checkbox', { name: /^Select APP-/ }).first();
		await first.check();
		const bar = page.getByRole('toolbar', { name: 'Bulk actions' });
		await expect(bar).toContainText('1 selected');
		await bar.getByLabel('Set priority').selectOption({ label: 'Highest' });
		await expect(page.getByText('Priority: 1 item updated')).toBeVisible();
		await expect(bar).toBeHidden();
	});

	test('SW-4 board: right-click a card to move it to another column', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click({ button: 'right' });
		const m = page.getByRole('menu', { name: 'APP-7 actions' });
		await expect(m.getByRole('menuitem', { name: 'Open' })).toBeVisible();
		await m.getByRole('menuitem', { name: 'Move to Done' }).click();
		await expect(card(column(page, 'Done'), 'APP-7')).toBeVisible();
		await card(page, 'APP-7').click({ button: 'right' });
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu', { name: 'APP-7 actions' })).toHaveCount(0);
	});
});
