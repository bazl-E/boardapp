// Signing in with chosen repositories (an optional GitHub App; off unless the copy has one).
import { test, expect } from './fixtures';

test('GA-1 the second sign-in button shows only when the copy has a GitHub App', async ({ page }) => {
	await page.addInitScript(() => sessionStorage.setItem('boardapp-mock-signed-out', '1'));
	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Continue with GitHub' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Choose which repositories' })).toHaveCount(0);

	await page.addInitScript(() => sessionStorage.setItem('boardapp-mock-chosen-repos', '1'));
	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Choose which repositories' })).toBeVisible();
	await expect(page.getByText('Spaces in a personal account need the first button.')).toBeVisible();
});

test('GA-2 signed in with chosen repositories: where to change them, and no space in the personal account', async ({ page }) => {
	await page.addInitScript(() => sessionStorage.setItem('boardapp-mock-chosen-repos', '1'));
	await page.goto('/spaces');
	await page.getByRole('link', { name: 'Change which repositories boardapp can reach' }).click();
	await expect(page.getByRole('link', { name: 'Choose repositories on GitHub' })).toHaveAttribute('href', /^https:\/\/github\.com\/apps\//);
	await page.goto('/spaces/new');
	await expect(page.locator('option', { hasText: 'acme' }).first()).toBeAttached();
	const owners = await page.getByLabel(/owner/i).first().locator('option').allTextContents();
	expect(owners.map((o) => o.trim())).toEqual(['acme']);
});

test('GA-3 the usual sign-in shows none of this', async ({ page }) => {
	await page.goto('/spaces');
	await expect(page.getByRole('heading', { name: 'Spaces', level: 1 })).toBeVisible();
	await expect(page.getByText('chosen repositories')).toHaveCount(0);
	await page.goto('/settings/account');
	await expect(page.getByRole('heading', { name: 'Repositories boardapp can reach' })).toHaveCount(0);
});
