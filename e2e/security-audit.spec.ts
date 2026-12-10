// Security and data-safety audit 2026-12-10 (replica/security-audit.md): UI parts of the fixes.
import { test, expect, confirmDialog, SPACE } from './fixtures';

test.describe('SA field options', () => {
	test('SA-01 removing a select option asks first; Cancel keeps it, confirming removes only that one', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByRole('button', { name: 'Create field' }).click();
		const box = page.getByRole('dialog', { name: 'Create field' });
		await box.getByRole('textbox', { name: 'Name' }).fill('Risk');
		await box.getByLabel('Type').selectOption({ label: 'Single select' });
		await box.getByRole('textbox', { name: 'Option 1' }).fill('Low');
		await box.getByRole('button', { name: 'Add option' }).click();
		await box.getByRole('textbox', { name: 'Option 2' }).fill('High');
		await box.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByRole('cell', { name: 'Low, High' })).toBeVisible();

		await page.getByRole('button', { name: 'Edit Risk' }).click();
		const edit = page.getByRole('dialog', { name: 'Edit Risk' });
		await edit.getByRole('button', { name: 'Remove option High' }).click();
		await edit.getByRole('button', { name: 'Save', exact: true }).click();
		const ask = confirmDialog(page, 'Remove the option High?');
		await expect(ask).toContainText('loses that value');
		await ask.getByRole('button', { name: 'Cancel' }).click();
		await expect(ask).toBeHidden();
		await expect(page.getByRole('cell', { name: 'Low, High' })).toBeVisible();

		await edit.getByRole('button', { name: 'Save', exact: true }).click();
		await confirmDialog(page, 'Remove the option High?').getByRole('button', { name: 'Remove and save' }).click();
		await expect(page.getByText('Field saved')).toBeVisible();
		await expect(page.getByRole('cell', { name: 'Low', exact: true })).toBeVisible();
	});

	test('SA-02 a rename without removing anything saves without a question', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		await page.getByRole('button', { name: 'Edit Team' }).click();
		const edit = page.getByRole('dialog', { name: 'Edit Team' });
		await edit.getByRole('textbox', { name: 'Name' }).fill('Squad');
		await edit.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText('Field saved')).toBeVisible();
		await expect(page.getByRole('cell', { name: 'Squad', exact: true })).toBeVisible();
	});
});
