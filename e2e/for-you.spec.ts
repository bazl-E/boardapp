// Inventory 27 and 28: the For you page (/for-you) on the mock. Signed in as alex-dev.
// Seed: alex-dev has APP-1, 6, 8 and 15 open (APP-4 and APP-25 are done); even-numbered items are watched;
// "My open bugs" is the one starred filter.
import { test, expect } from './fixtures';

test.describe('For you page', () => {
	test('FY-1 tabs: assigned to me, viewed (empty), starred filters, watching', async ({ page }) => {
		await page.goto('/for-you');
		await expect(page.getByRole('heading', { level: 1, name: 'For you' })).toBeVisible();
		// Worked on is the first tab; the others are one click away.
		await expect(page.getByRole('tab', { name: 'Worked on' })).toHaveAttribute('aria-selected', 'true');
		await page.getByRole('tab', { name: 'Assigned to me' }).click();

		const assigned = page.getByRole('list', { name: 'Assigned to me' });
		await expect(assigned.getByRole('listitem')).toHaveCount(4);
		for (const t of ['Sign-in and accounts', 'Store sessions in an encrypted cookie', 'Drag cards between board columns', 'Keep filters in the URL'])
			await expect(assigned).toContainText(t);
		await expect(assigned).not.toContainText('Sign in with GitHub');

		await page.getByRole('tab', { name: 'Viewed' }).click();
		await expect(page.getByText('Items you open show up here, newest first.')).toBeVisible();

		await page.getByRole('tab', { name: 'Starred' }).click();
		const starred = page.getByRole('list', { name: 'Starred filters' });
		await expect(starred.getByRole('link')).toHaveCount(1);
		await expect(starred).toContainText('My open bugs');
		await expect(starred).not.toContainText('High priority on the board');

		await page.getByRole('tab', { name: 'Watching' }).click();
		const watching = page.getByRole('list', { name: 'Watching' });
		await expect(watching).toContainText('APP-2');
		await expect(watching).not.toContainText('APP-7');
	});

	test('FY-2 opening items records them in Recently viewed, newest first, and Clear empties it', async ({ page }) => {
		await page.goto('/s/APP/item/7');
		await expect(page.getByRole('heading', { level: 1, name: 'Redirect loop after the token expires' })).toBeVisible();
		await page.goto('/s/APP/item/9');
		await expect(page.getByRole('heading', { level: 1, name: 'Rank items in the backlog' })).toBeVisible();

		await page.goto('/for-you?tab=viewed');
		const recent = page.getByRole('list', { name: 'Recently viewed' });
		await expect(recent.getByRole('listitem')).toHaveCount(2);
		await expect(recent.getByRole('listitem').first()).toContainText('APP-9');
		await expect(recent.getByRole('listitem').first()).toContainText('Rank items in the backlog');
		await expect(recent.getByRole('listitem').nth(1)).toContainText('Redirect loop after the token expires');

		// Rows open the item again.
		await recent.getByRole('link', { name: /APP-7/ }).click();
		await expect(page).toHaveURL(/\/s\/APP\/item\/7$/);

		await page.goto('/for-you?tab=viewed');
		await expect(page.getByRole('list', { name: 'Recently viewed' }).getByRole('listitem').first()).toContainText('APP-7');
		await page.getByRole('button', { name: 'Clear' }).click();
		await expect(page.getByText('Items you open show up here, newest first.')).toBeVisible();
	});

	test('FY-3 the starred filter opens its search', async ({ page }) => {
		await page.goto('/for-you?tab=starred');
		await page.getByRole('list', { name: 'Starred filters' }).getByRole('link', { name: /My open bugs/ }).click();
		await expect(page).toHaveURL(/\/search\?/);
	});

	test('FY-4 empty states use our wording when nothing matches', async ({ page }) => {
		await page.goto('/for-you?tab=starred');
		await expect(page.getByRole('list', { name: 'Starred filters' })).toBeVisible();
		// Unstar the only starred filter on the Filters page, then come back.
		await page.goto('/filters');
		const unstar = page.getByRole('button', { name: 'Unstar My open bugs' });
		await unstar.click();
		await expect(page.getByRole('button', { name: 'Star My open bugs' })).toHaveAttribute('aria-pressed', 'false');
		// Client-side navigation: the mock keeps saved filters in memory only, a full reload would reseed them.
		await page.evaluate(() => {
			const a = document.createElement('a');
			a.href = '/for-you?tab=starred';
			document.body.append(a);
			a.click();
		});
		await expect(page.getByRole('heading', { level: 1, name: 'For you' })).toBeVisible();
		await expect(page.getByText('No starred filters yet.')).toBeVisible();
	});
});
