// PLATFORM round 4: email notifications, filter email subscriptions, space notification rules, space templates,
// automation rules, query functions, organization work types, phone fixes. Mock mode.
import { expect, test } from './fixtures';

test.describe('email notifications', () => {
	test('PE-1 add an address, confirm it from the dev mail catcher, choose emails, unsubscribe from the digest', async ({ page }) => {
		await page.goto('/settings/notifications');
		const email = page.getByTestId('email-settings');
		await email.getByLabel('Email address').fill('alex@example.com');
		await email.getByRole('button', { name: 'Save address' }).click();
		await expect(email.getByTestId('email-address')).toHaveText('alex@example.com');
		await expect(email.getByText('Waiting for confirmation')).toBeVisible();

		await page.goto('/dev/mail');
		const mail = page.getByTestId('dev-mail');
		await mail.getByRole('button', { name: /Confirm your email for boardapp/ }).click();
		await mail.getByRole('link', { name: /\/email\/confirm\?token=/ }).click();
		await expect(page.getByTestId('email-confirmed')).toContainText('alex@example.com');

		await page.goto('/settings/notifications');
		await expect(email.getByText('Confirmed')).toBeVisible();
		await email.getByLabel('Daily digest of unread updates at').check();
		await email.getByLabel('Digest hour').selectOption('7');
		await email.getByRole('checkbox', { name: /Status changes on items I watch/ }).uncheck();
		await expect(email.getByTestId('email-save-state')).toHaveText('Saved');
		await page.reload();
		await expect(email.getByLabel('Daily digest of unread updates at')).toBeChecked();
		await expect(email.getByLabel('Digest hour')).toHaveValue('7');
		await expect(email.getByRole('checkbox', { name: /Status changes on items I watch/ })).not.toBeChecked();

		await page.goto('/email/unsubscribe?token=mock-unsub.digest');
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByTestId('unsubscribed')).toContainText('the daily digest');
		await page.goto('/settings/notifications');
		await expect(email.getByLabel('Daily digest of unread updates at')).not.toBeChecked();
	});

	test('PE-2 a bad unsubscribe link explains itself', async ({ page }) => {
		await page.goto('/email/unsubscribe?token=forged');
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByText('This unsubscribe link is not valid or has expired')).toBeVisible();
	});
});
