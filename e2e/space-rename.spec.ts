// Renaming a space shows the new name everywhere, including the sidebar's Spaces list and the space switcher
// (found in use: the list kept the GitHub Project's old title).
import { test, expect, SPACE } from './fixtures';

test('SN-1 a renamed space shows its new name in the Spaces list', async ({ page }) => {
	await page.goto(`/s/${SPACE}/settings/details`);
	const nameBox = page.getByRole('textbox', { name: 'Name', exact: true });
	await nameBox.fill('Renamed space');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Space details saved')).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Spaces' }).getByRole('link', { name: /Renamed space/ })).toBeVisible();
});
