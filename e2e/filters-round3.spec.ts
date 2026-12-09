// Feature round 3: search list or detail view (77), copy a filter and shared filters (78).
import { test, expect, mockConfig } from './fixtures';

test.describe('Search views and shared filters', () => {
	test('SV-1 switch search results between list view and detail view', async ({ page }) => {
		await page.goto('/search?q=board');
		const list = page.getByRole('list').filter({ has: page.getByRole('checkbox', { name: /^Select APP-/ }) });
		await expect(list.getByRole('link').first()).toBeVisible();
		await page.getByRole('button', { name: 'Detail view' }).click();
		await expect(page).toHaveURL(/view=detail/);
		await expect(page.getByRole('region', { name: /APP-\d+ details/ })).toBeVisible();
		const second = list.getByRole('link').nth(1);
		const key = ((await second.textContent()) ?? '').match(/APP-\d+/)![0];
		await second.click();
		await expect(page.getByRole('region', { name: `${key} details` })).toBeVisible();
		await expect(page).toHaveURL(new RegExp(`sel=${key}`));
		await page.getByRole('button', { name: 'List view' }).click();
		await expect(page.getByRole('region', { name: /details/ })).toHaveCount(0);
	});

	test('SV-2 copy a filter, share it with a space, copy the shared one and stop sharing', async ({ page }) => {
		await page.goto('/filters');
		await page.getByRole('button', { name: 'Copy My open bugs' }).click();
		await expect(page.getByText('Copied as "Copy of My open bugs"')).toBeVisible();
		await expect(page.getByRole('link', { name: 'Copy of My open bugs' })).toBeVisible();

		await page.getByRole('button', { name: 'Share My open bugs' }).click();
		await page.getByRole('dialog', { name: 'Share filter' }).getByRole('button', { name: 'Share' }).click();
		await expect(page.getByText('"My open bugs" is shared with App platform')).toBeVisible();
		const shared = page.getByRole('region', { name: 'Shared in your spaces' });
		await expect(shared.getByRole('link', { name: 'My open bugs' })).toBeVisible();
		const cfg = (await mockConfig(page)).config;
		expect(cfg.sharedFilters).toEqual([expect.objectContaining({ name: 'My open bugs', query: expect.stringContaining('type = Bug') })]);

		await shared.getByRole('button', { name: 'Copy shared My open bugs' }).click();
		await expect(page.getByText('Saved to your filters as "Copy of My open bugs (2)"')).toBeVisible();
		await shared.getByRole('button', { name: 'Stop sharing My open bugs' }).click();
		await expect(shared.getByText('Nothing shared yet.')).toBeVisible();
	});
});
