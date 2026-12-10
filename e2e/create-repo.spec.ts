// The create dialog's Repository field: only in spaces with several repositories, starts at the space default, and
// the new issue is created in the picked repository (its key carries that repository's name).
import type { Page } from '@playwright/test';
import { test, expect, confirmDialog, gotoBoard, mockItem, SPACE } from './fixtures';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Create work item' });

async function openCreate(page: Page) {
	await gotoBoard(page);
	await page.keyboard.press('c');
	await expect(dialog(page)).toBeVisible();
	return dialog(page);
}

async function linkWeb(page: Page) {
	await page.goto(`/s/${SPACE}/settings/details`);
	const section = page.getByTestId('details-repos');
	await section.getByRole('button', { name: 'Link a repository' }).click();
	await section.getByRole('list', { name: 'Repositories you can link' }).getByRole('button', { name: 'Link acme/web' }).click();
	await confirmDialog(page, 'Link acme/web?').getByRole('button', { name: 'Link repository' }).click();
	await expect(section.getByRole('list', { name: 'Linked repositories' }).getByRole('listitem')).toHaveCount(2);
}

test('CR-1 a one-repository space has no Repository field', async ({ page }) => {
	const d = await openCreate(page);
	await expect(d.getByLabel('Summary (required)')).toBeVisible();
	await expect(d.getByRole('combobox', { name: 'Repository' })).toHaveCount(0);
});

test('CR-2 with two repositories, the new issue goes to the one picked', async ({ page }) => {
	await linkWeb(page);
	const d = await openCreate(page);
	const repo = d.getByRole('combobox', { name: 'Repository' });
	await expect(repo).toBeVisible();
	await expect(repo.locator('option:checked')).toHaveText('acme/app (default)');
	await expect(repo.locator('option')).toHaveText(['acme/app (default)', 'acme/web']);
	await repo.selectOption({ label: 'acme/web' });
	await d.getByLabel('Summary (required)').fill('Landing page copy');
	await d.getByRole('button', { name: 'Create', exact: true }).click();
	const toast = page.getByText(/^APP-web-\d+ created$/);
	await expect(toast).toBeVisible();
	const key = (await toast.textContent())!.replace(' created', '');
	expect(((await mockItem(page, key)) as { repo: string; title: string })).toMatchObject({ repo: 'R_web', title: 'Landing page copy' });
});
