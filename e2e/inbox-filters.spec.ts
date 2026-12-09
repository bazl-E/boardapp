// Inventory 33: inbox filters in the bell menu (All, Direct, Watching, Only unread), on the mock.
// Seed: mentioned APP-7 (unread), assigned APP-4 (unread), status change APP-8 (unread), comment APP-7 (read).
import { test, expect, gotoBoard } from './fixtures';

test.describe('Inbox filters', () => {
	test('IF-1 Direct, Watching and Only unread', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Notifications, 3 unread' }).click();
		const menu = page.getByRole('menu');
		const rows = menu.getByRole('menuitem');
		await expect(rows).toHaveCount(4);
		await expect(menu.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');

		await menu.getByRole('button', { name: /^Direct/ }).click();
		await expect(rows).toHaveCount(2);
		await expect(rows.first()).toContainText('mentioned you');
		await expect(rows.nth(1)).toContainText('assigned you APP-4');

		await menu.getByRole('button', { name: /^Watching/ }).click();
		await expect(rows).toHaveCount(2);
		await expect(menu).toContainText('moved APP-8 to In Review');
		await expect(menu).toContainText('commented on APP-7');

		await menu.getByRole('switch', { name: 'Only unread' }).check();
		await expect(rows).toHaveCount(1);
		await expect(rows.first()).toContainText('moved APP-8');
	});

	test('IF-2 empty tab wording, and the choice is remembered after a reload', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Notifications, 3 unread' }).click();
		let menu = page.getByRole('menu');
		await menu.getByRole('button', { name: 'Mark all as read' }).click();
		await menu.getByRole('button', { name: /^Direct/ }).click();
		await menu.getByRole('switch', { name: 'Only unread' }).check();
		await expect(menu.getByRole('menuitem')).toHaveCount(0);
		await expect(menu.getByTestId('inbox-empty')).toHaveText('Nothing unread in Direct.');

		await page.reload();
		await page.getByRole('button', { name: 'Notifications', exact: true }).click();
		menu = page.getByRole('menu');
		await expect(menu.getByRole('button', { name: /^Direct/ })).toHaveAttribute('aria-pressed', 'true');
		await expect(menu.getByRole('switch', { name: 'Only unread' })).toBeChecked();

		await menu.getByRole('switch', { name: 'Only unread' }).uncheck();
		await expect(menu.getByRole('menuitem')).toHaveCount(2);
	});
});
