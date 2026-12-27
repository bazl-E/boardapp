// Customer tickets (optional; off unless the copy sets TICKETS=on).
import { test, expect } from './fixtures';

const turnOn = "sessionStorage.setItem('boardapp-mock-tickets', '1')";

test('TK-1 off by default: no tab, no page, no form', async ({ page }) => {
	await page.goto('/s/APP/board');
	await expect(page.getByRole('link', { name: 'Reports' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Tickets' })).toHaveCount(0);
	await page.goto('/s/APP/tickets');
	await expect(page.getByText('Tickets are off on this copy of boardapp.')).toBeVisible();
	await page.goto('/support/mock-form-0001');
	await expect(page.getByRole('heading', { name: 'This form is not open' })).toBeVisible();
});

test('TK-2 a customer without an account sends the form, and reads the answer on the private page', async ({ page }) => {
	await page.addInitScript(turnOn);
	await page.addInitScript(() => {
		if (!sessionStorage.getItem('tk-in')) sessionStorage.setItem('boardapp-mock-signed-out', '1');
		else sessionStorage.removeItem('boardapp-mock-signed-out');
	});
	await page.goto('/support/mock-form-0001');
	await expect(page.getByRole('heading', { name: 'Acme support' })).toBeVisible();
	await expect(page.getByRole('link', { name: /Sign in/ })).toHaveCount(0);
	await page.getByLabel('Subject').fill('Cannot log in');
	await page.getByLabel('Message').fill('It says <b>error 7</b>.');
	await page.getByLabel('Name (optional)').fill('Sam');
	await page.getByRole('button', { name: 'Send' }).click();
	await expect(page).toHaveURL(/\/support\/ticket#[\w-]{43}$/);
	const link = page.url();
	await expect(page.getByRole('heading', { name: 'Cannot log in' })).toBeVisible();
	// Shown as written, never as HTML.
	await expect(page.getByText('It says <b>error 7</b>.')).toBeVisible();

	// The team answers.
	await page.evaluate(() => sessionStorage.setItem('tk-in', '1'));
	await page.goto('/s/APP/tickets');
	await page.getByRole('link', { name: /Cannot log in/ }).click();
	await page.getByLabel(/^Answer, sent as Acme support/).fill('Try again now.');
	await page.getByRole('button', { name: 'Send answer' }).click();
	await expect(page.getByRole('list', { name: 'Messages' })).toContainText('alex-dev');

	// The customer sees the answer, from the team by its public name.
	await page.goto(link);
	const messages = page.getByRole('list', { name: 'Messages' });
	await expect(messages).toContainText('Try again now.');
	await expect(messages).toContainText('Acme support');
	await expect(page.locator('body')).not.toContainText('alex-dev');
});

test('TK-3 a ticket gets a new issue, without the text of the customer, and leaves the "Needs an issue" list', async ({ page }) => {
	await page.addInitScript(turnOn);
	await page.goto('/s/APP/board');
	await page.getByRole('link', { name: 'Tickets', exact: true }).click();
	await page.getByRole('button', { name: 'Needs an issue' }).click();
	await page.getByRole('link', { name: /The export file is empty/ }).click();
	await page.getByRole('button', { name: 'Create issue' }).click();
	const dialog = page.getByRole('dialog', { name: 'Create an issue for this ticket' });
	await expect(dialog.getByLabel('Title')).toHaveValue('The export file is empty');
	await expect(dialog.getByLabel('Description')).toHaveValue('');
	await dialog.getByLabel('Title').fill('Export writes no rows');
	await dialog.getByRole('button', { name: 'Create and link' }).click();
	await expect(page.getByRole('region', { name: 'Linked issue' }).getByRole('link', { name: /Export writes no rows/ })).toBeVisible();
	await page.getByRole('link', { name: 'All tickets' }).click();
	await page.getByRole('button', { name: 'Needs an issue' }).click();
	await expect(page.getByRole('heading', { name: 'No tickets here' })).toBeVisible();
});

test('TK-4 deleting a ticket asks first; closing the form shuts the public page', async ({ page }) => {
	await page.addInitScript(turnOn);
	await page.goto('/s/APP/tickets?ticket=tk_1');
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'The export file is empty' })).toBeVisible();
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	await page.getByRole('button', { name: 'Delete ticket' }).click();
	await expect(page.getByRole('heading', { name: 'No tickets here' })).toBeVisible();
	await page.getByRole('button', { name: 'Form settings' }).click();
	await page.getByLabel('Take new tickets').uncheck();
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('The form is closed.')).toBeVisible();
	await page.goto('/support/mock-form-0001');
	await expect(page.getByRole('heading', { name: 'This form is not open' })).toBeVisible();
});
