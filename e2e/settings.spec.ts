// F03: board settings. Statuses (create, delete with items), column mapping, rename, WIP limits, quick filters.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBoard, column, cardKeys, card, mockConfig, mockItem, quickFilter, SPACE } from './fixtures';

async function gotoSettings(page: Page) {
	await page.goto(`/s/${SPACE}/settings/board`);
	await expect(page.getByRole('heading', { level: 1, name: 'Board settings' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Column name' }).first()).toBeVisible();
}
const statusRow = (page: Page, name: string) =>
	page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Rename' }) }).filter({ hasText: name });
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save changes' });

async function deleteStatus(page: Page, name: string, moveTo: string) {
	await statusRow(page, name).getByRole('button', { name: 'Delete' }).click();
	const box = page.getByRole('alertdialog', { name: `Delete ${name}` });
	await expect(box).toBeVisible();
	await box.getByLabel(/^Move its items to/).selectOption({ label: moveTo });
	await box.getByRole('button', { name: 'Delete status' }).click();
	await expect(page.getByText(`${name} deleted`)).toBeVisible();
}

/** Drag a status chip (found by its text) into a target drop area. */
async function dragChip(page: Page, chip: Locator, target: Locator) {
	const a = (await chip.boundingBox())!;
	await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
	await page.mouse.down();
	await page.mouse.move(a.x + a.width / 2 + 4, a.y + a.height / 2 + 4, { steps: 3 });
	const b = (await target.boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 });
	await page.waitForTimeout(200);
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 1);
	await page.mouse.up();
	await page.waitForTimeout(300);
}

test.describe('F03 board settings', () => {
	test('F03-E1 deleting a status with items asks where to move them', async ({ page }) => {
		await gotoSettings(page);
		await statusRow(page, 'Ready for Testing').getByRole('button', { name: 'Delete' }).click();
		const box = page.getByRole('alertdialog', { name: 'Delete Ready for Testing' });
		await expect(box).toContainText('2 items have this status.');
		await box.getByLabel(/^Move its items to/).selectOption({ label: 'In Review' });
		await box.getByRole('button', { name: 'Delete status' }).click();
		await expect(page.getByText('Ready for Testing deleted')).toBeVisible();
		await expect(statusRow(page, 'Ready for Testing')).toHaveCount(0);
		expect((await mockItem(page, 'APP-10')).statusId).toBe('st_review');
		expect((await mockItem(page, 'APP-11')).statusId).toBe('st_review');
		await gotoBoard(page);
		expect((await cardKeys(column(page, 'In Progress'))).sort()).toEqual(['APP-10', 'APP-11', 'APP-15', 'APP-5', 'APP-6', 'APP-8']);
	});

	test('F03-H1 add status "Ready for Testing" with a category and map it to a column', async ({ page }) => {
		await gotoSettings(page);
		// The seed already has one; delete it first (its items go to In Review), then create it fresh.
		await deleteStatus(page, 'Ready for Testing', 'In Review');
		await page.getByLabel('New status').fill('Ready for Testing');
		await page.getByLabel(/^Category/).selectOption({ label: 'In progress' });
		await page.getByRole('button', { name: 'Create status' }).click();
		await expect(page.getByText('Ready for Testing created.')).toBeVisible();
		await expect(statusRow(page, 'Ready for Testing')).toContainText('In progress');

		// It lands in "Unmapped statuses"; drag it into the (now empty) "Ready for Testing" column.
		const unmapped = page.getByRole('heading', { name: 'Unmapped statuses' }).locator('xpath=..');
		const chip = unmapped.getByText('Ready for Testing', { exact: true });
		await expect(chip).toBeVisible();
		const col = page.getByLabel('Column Ready for Testing');
		// The column editor sits above the statuses list; bring it (and the unmapped strip under it) into view first.
		await col.first().scrollIntoViewIfNeeded();
		await dragChip(page, chip, col.getByText('No statuses: this column will stay empty.').locator('xpath=preceding-sibling::div[1]'));
		await expect(col.getByText('Ready for Testing', { exact: true })).toBeVisible();
		await saveButton(page).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();

		const { config, statuses } = await mockConfig(page);
		const st = statuses.find((s: { name: string }) => s.name === 'Ready for Testing');
		expect(st.category).toBe('inprogress');
		expect(config.boards[0].columns[2].statuses).toEqual([st.id]);
	});

	test('F03-E2 a duplicate status name is refused', async ({ page }) => {
		await gotoSettings(page);
		await page.getByLabel('New status').fill('done');
		await page.getByRole('button', { name: 'Create status' }).click();
		await expect(page.getByText('There is already a status called done')).toBeVisible();
	});

	test('F03-H2 rename a status keeps its items', async ({ page }) => {
		await gotoSettings(page);
		await statusRow(page, 'In Review').getByRole('button', { name: 'Rename' }).click();
		const input = page.getByRole('textbox', { name: 'New name for In Review' });
		await input.fill('Code review');
		await input.press('Enter');
		await expect(statusRow(page, 'Code review')).toBeVisible();
		expect((await mockItem(page, 'APP-5')).statusId).toBe('st_review');
	});

	test('F03-H3 rename a column', async ({ page }) => {
		await gotoSettings(page);
		await page.getByRole('textbox', { name: 'Column name' }).nth(2).fill('QA');
		await expect(page.getByText('Unsaved changes')).toBeVisible();
		await saveButton(page).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		await gotoBoard(page);
		await expect(column(page, 'QA')).toBeVisible();
		expect((await cardKeys(column(page, 'QA'))).sort()).toEqual(['APP-10', 'APP-11']);
	});

	test('F03-H4 set WIP limits, the board header warns', async ({ page }) => {
		await gotoSettings(page);
		const todo = page.getByLabel('Column To Do');
		await todo.getByLabel('Max').fill('2');
		await saveButton(page).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		await gotoBoard(page);
		await expect(column(page, 'To Do')).toHaveAccessibleName(/over the limit of 2/);
		await expect(column(page, 'To Do').getByText('4 of max 2')).toBeVisible();
	});

	test('F03-E3 min above max cannot be saved', async ({ page }) => {
		await gotoSettings(page);
		const todo = page.getByLabel('Column To Do');
		await todo.getByLabel('Min').fill('5');
		await todo.getByLabel('Max').fill('2');
		await expect(page.getByRole('alert').filter({ hasText: 'To Do: the minimum is above the maximum.' })).toBeVisible();
		await expect(saveButton(page)).toBeDisabled();
	});

	test('F03-H5 add a custom (quick) filter and use it on the board', async ({ page }) => {
		await gotoSettings(page);
		await page.getByRole('button', { name: 'Add quick filter' }).click();
		await page.getByRole('textbox', { name: 'Filter name' }).last().fill('Riya');
		await page.getByLabel('Filter query').last().fill('assignee = riya-k');
		await page.getByRole('textbox', { name: 'Filter description' }).last().fill("Riya's work");
		await saveButton(page).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		await gotoBoard(page);
		await (await quickFilter(page, 'Riya')).click(); // quick filters live in the Custom filters dropdown
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-11', 'APP-13', 'APP-5', 'APP-8', 'APP-9']);
		await expect(card(page, 'APP-7')).toBeHidden();
	});

	test('F03-E4 a quick filter without a query cannot be saved', async ({ page }) => {
		await gotoSettings(page);
		await page.getByRole('button', { name: 'Add quick filter' }).click();
		await page.getByRole('textbox', { name: 'Filter name' }).last().fill('Half done');
		await expect(page.getByRole('alert').filter({ hasText: 'Every quick filter needs a name and a query.' })).toBeVisible();
		await expect(saveButton(page)).toBeDisabled();
	});
});
