// Jira-style share links: /browse/KEY-123 opens the item page; unknown keys show a not-found state.
import { test, expect } from './fixtures';

test.describe('share links (/browse)', () => {
	test('SH-1 /browse/APP-12 opens the item page of APP-12', async ({ page }) => {
		await page.goto('/browse/APP-12');
		await expect(page).toHaveURL(/\/s\/APP\/item\/12$/);
		await expect(page.getByText('APP-12').first()).toBeVisible();
	});

	test('SH-2 lower-case keys work too', async ({ page }) => {
		await page.goto('/browse/app-12');
		await expect(page).toHaveURL(/\/s\/APP\/item\/12$/);
	});

	test('SH-3 unknown item, unknown space and malformed keys show the not-found state', async ({ page }) => {
		// A dead number in a known space opens the item page, which says so.
		await page.goto('/browse/APP-99999');
		await expect(page).toHaveURL(/\/s\/APP\/item\/99999$/);
		await expect(page.getByRole('heading', { name: 'Work item not found' })).toBeVisible();
		await expect(page.getByText('APP-99999 does not exist in this space')).toBeVisible();
		for (const [key, text] of [
			['NOPE-1', /No space you can open has the key NOPE/],
			['hello', /is not a work item key/]
		] as const) {
			await page.goto(`/browse/${key}`);
			const box = page.getByTestId('browse-not-found');
			await expect(box.getByRole('heading', { name: 'Work item not found' })).toBeVisible();
			await expect(box).toContainText(text);
			await expect(box.getByRole('link', { name: 'Go to your spaces' })).toHaveAttribute('href', '/spaces');
		}
	});
});
