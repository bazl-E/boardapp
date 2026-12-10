// Account settings: deleting your boardapp account needs your GitHub username typed in, then signs you out
// (DELETE /me existed with no screen that called it; found while writing the help desk).
import { test, expect } from './fixtures';

test('ACC-1 the profile menu opens Account, which lists what the app keeps', async ({ page }) => {
	await page.goto('/spaces');
	await page.getByRole('button', { name: 'Your profile and settings' }).click();
	await page.getByRole('menuitem', { name: 'Account' }).click();
	await expect(page).toHaveURL(/\/settings\/account$/);
	await expect(page.getByRole('heading', { name: 'What boardapp keeps about you' })).toBeVisible();
	await expect(page.getByText('You sign in to boardapp with your GitHub account, @alex-dev.')).toBeVisible();
});

test('ACC-2 deleting needs the username, can be cancelled, and signs you out', async ({ page }) => {
	await page.goto('/settings/account');
	await page.getByRole('button', { name: 'Delete my account' }).click();
	const dialog = page.getByRole('dialog', { name: 'Delete your boardapp account?' });
	const confirm = dialog.getByRole('button', { name: 'Delete my account' });
	await expect(confirm).toBeDisabled();
	await dialog.getByLabel(/Type your GitHub username/).fill('someone-else');
	await expect(confirm).toBeDisabled();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	expect(await page.evaluate(() => (window as unknown as { __mock: { accountDeleted: boolean } }).__mock.accountDeleted)).toBe(false);

	await page.getByRole('button', { name: 'Delete my account' }).click();
	await dialog.getByLabel(/Type your GitHub username/).fill('Alex-Dev');
	await expect(confirm).toBeEnabled();
	await confirm.click();
	await expect(page.getByText('Your boardapp account is deleted. Your work is still on GitHub.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Continue with GitHub' })).toBeVisible();
	expect(await page.evaluate(() => (window as unknown as { __mock: { accountDeleted: boolean } }).__mock.accountDeleted)).toBe(true);
});
