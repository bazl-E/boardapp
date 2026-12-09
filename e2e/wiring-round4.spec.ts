// Round 4 final wiring (mock): the space Details page shows the working days read-only, with a link to edit them.
import { expect, SPACE, test } from './fixtures';

test('W4-1 space details show the working days and link to board settings to edit them', async ({ page }) => {
	await page.goto(`/s/${SPACE}/settings/details`);
	const summary = page.getByTestId('details-working-days');
	await expect(summary).toContainText('Every day counts', { timeout: 15_000 });

	await summary.getByRole('link', { name: 'Edit working days in Board settings' }).click();
	await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/settings/board#wd-h$`));
	const wd = page.getByTestId('working-days');
	await wd.getByTestId('wd-on').check();
	await wd.getByTestId('wd-off').fill('2026-12-08');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Board settings saved')).toBeVisible();

	await page.goto(`/s/${SPACE}/settings/details`);
	await expect(summary).toContainText('Mon, Tue, Wed, Thu, Fri, except 1 non-working date.');
	await expect(summary).toContainText('Non-working: 2026-12-08');
	// Read-only here: no inputs in the summary.
	await expect(summary.locator('input, textarea, select')).toHaveCount(0);
});
