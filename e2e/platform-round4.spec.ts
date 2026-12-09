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

	test('PE-3 subscribe to a saved filter, get its email, stop it from the email link', async ({ page }) => {
		// A confirmed address first.
		await page.goto('/settings/notifications');
		const email = page.getByTestId('email-settings');
		await email.getByLabel('Email address').fill('alex@example.com');
		await email.getByRole('button', { name: 'Save address' }).click();
		await expect(email.getByText('Waiting for confirmation')).toBeVisible();
		await page.goto('/email/confirm?token=mock.alex%40example.com');
		await expect(page.getByTestId('email-confirmed')).toBeVisible();

		await page.goto('/filters');
		// Board views cannot be emailed: no mail button on them.
		await expect(page.getByRole('button', { name: 'Email subscription for High priority on the board' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Email subscription for My open bugs' }).click();
		const dlg = page.getByRole('dialog', { name: 'Email "My open bugs"' });
		await dlg.getByRole('combobox', { name: 'How often' }).selectOption('weekly');
		await dlg.getByRole('combobox', { name: 'Day of the week' }).selectOption('2');
		await dlg.getByRole('combobox', { name: 'Hour' }).selectOption('9');
		await dlg.getByRole('button', { name: 'Subscribe' }).click();
		await expect(dlg.getByRole('list', { name: 'Current subscriptions' })).toContainText('Every Tuesday at 09:00');
		await page.keyboard.press('Escape');

		await page.goto('/settings/notifications');
		await expect(page.getByTestId('filter-subscriptions')).toContainText('My open bugs');
		await expect(page.getByTestId('filter-subscriptions')).toContainText('Every Tuesday at 09:00');

		// The hourly run (the mock sends at once).
		expect(await page.evaluate(() => (window as unknown as { __mock: { platformSendDue: () => number } }).__mock.platformSendDue())).toBe(1);
		await page.goto('/dev/mail');
		await page.getByRole('button', { name: /My open bugs: \d+ work items?/ }).click();
		await page.getByTestId('dev-mail').getByRole('link', { name: /\/email\/unsubscribe\?token=/ }).click();
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByTestId('unsubscribed')).toContainText('this filter subscription');
		await page.goto('/settings/notifications');
		await expect(page.getByText('None yet. Subscribe to a saved filter')).toBeVisible();
	});

	test('PE-2 a bad unsubscribe link explains itself', async ({ page }) => {
		await page.goto('/email/unsubscribe?token=forged');
		await page.getByRole('button', { name: 'Unsubscribe' }).click();
		await expect(page.getByText('This unsubscribe link is not valid or has expired')).toBeVisible();
	});
});
