// F08: create a work item. Quick create, the `c` shortcut, the full form, inline create on board and backlog.
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, gotoBacklog, column, card, row, mockItem } from './fixtures';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Create work item' });

test.describe('F08 create a work item', () => {
	test('F08-H1 quick create from the top bar, item appears in the backlog without a reload', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('banner').getByRole('button', { name: 'Create' }).click();
		const d = dialog(page);
		await expect(d).toBeVisible();
		await d.getByLabel('Summary (required)').fill('Quick task from the top bar');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();
		await expect(page.getByText('APP-26 created')).toBeVisible();
		await expect(row(page.getByRole('region', { name: 'Backlog' }), 'APP-26')).toContainText('Quick task from the top bar');
	});

	test('F08-H2 the c shortcut opens create; Escape closes it', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		await expect(dialog(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();
		// Typing c in a text field does not open the dialog.
		await page.getByRole('textbox', { name: 'Search this board' }).fill('c');
		await expect(dialog(page)).toBeHidden();
	});

	test('F08-H3 full form: type, priority, new label, assignee, points, parent, sprint', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('banner').getByRole('button', { name: 'Create' }).click();
		const d = dialog(page);
		await d.getByLabel('Work type').selectOption('Bug');
		await d.getByLabel('Summary (required)').fill('Crash when the board has no columns');
		// A Bug starts with our steps template in the description.
		await expect(d.getByLabel('Description')).toHaveValue(/Steps to reproduce/);
		await d.getByLabel('Description').fill('Steps: delete every column, open the board.');
		await d.getByLabel('Assignee').selectOption('riya-k');
		await d.getByLabel('Priority').selectOption({ label: 'High' });
		await d.getByLabel(/^Sprint/).selectOption({ label: 'APP Sprint 1 (active)' });
		await d.getByLabel('Story points').fill('3');
		await d.getByLabel(/^Parent/).selectOption({ label: 'APP-2 Board and backlog' });
		const labels = d.getByRole('textbox', { name: 'Add a label' });
		await labels.fill('frontend');
		await labels.press('Enter');
		await labels.fill('needs-design');
		await d.getByRole('button', { name: /Create label .needs-design./ }).click();
		// The label is created on the server first, then added to the picker.
		await expect(labels).toHaveValue('');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();

		const c = card(column(page, 'To Do'), 'APP-26');
		await expect(c).toBeVisible();
		await expect(c).toHaveAccessibleName(/Crash when the board has no columns, Bug, High priority, assigned to Riya Kapoor, 3 points/);
		await expect(c.locator('..')).toContainText('needs-design'); // the card box around the link
		const it = await mockItem(page, 'APP-26');
		expect(it.parentId).toBe('I_2');
		expect(it.labels.map((l: { name: string }) => l.name).sort()).toEqual(['frontend', 'needs-design']);
		expect(it.body).toContain('Steps: delete every column');
	});

	test('F08-E3 the summary field has focus when the dialog opens', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		await expect(dialog(page)).toBeVisible();
		await page.screenshot({ path: 'e2e/artifacts/BUG-02.png' });
		await expect(dialog(page).getByLabel('Summary (required)')).toBeFocused({ timeout: 2000 });
	});

	test('F08-E1 an empty summary is refused with a message', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		const d = dialog(page);
		await d.getByLabel('Summary (required)').fill('   ');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d.getByRole('alert')).toHaveText('Give the work item a summary.');
		await expect(d).toBeVisible();
	});

	test('F08-E2 "Create another" keeps the dialog open; double click creates one item', async ({ page }) => {
		await gotoBacklog(page);
		await page.keyboard.press('c');
		const d = dialog(page);
		await d.getByLabel('Create another').check();
		await d.getByLabel('Summary (required)').fill('First of two ✨ café');
		await d.getByRole('button', { name: 'Create', exact: true }).dblclick();
		await expect(page.getByText('APP-26 created')).toBeVisible();
		await expect(d).toBeVisible();
		await expect(d.getByLabel('Summary (required)')).toHaveValue('');
		await page.waitForTimeout(500);
		expect(await mockItem(page, 'APP-27')).toBeNull();
		await expect(row(page, 'APP-26')).toContainText('First of two ✨ café');
	});

	test('F08-H4 inline create in a board column', async ({ page }) => {
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		await todo.getByRole('button', { name: 'Create' }).click();
		await todo.getByRole('textbox', { name: 'New item in To Do' }).fill('Inline card');
		await page.keyboard.press('Enter');
		await expect(card(todo, 'APP-26')).toBeVisible();
		const it = await mockItem(page, 'APP-26');
		expect(it.statusId).toBe('st_todo');
		expect(it.sprintId).toBe('it_1');
	});

	test('F08-H5 inline create in the backlog', async ({ page }) => {
		await gotoBacklog(page);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		await backlog.getByRole('button', { name: 'Create', exact: true }).click();
		await backlog.getByRole('textbox', { name: 'New item title' }).fill('Inline backlog story');
		await page.keyboard.press('Enter');
		await expect(row(backlog, 'APP-26')).toContainText('Inline backlog story');
		expect((await mockItem(page, 'APP-26')).sprintId).toBeNull();
	});
	test('F08-H6 Bug: Environment shows only for bugs and lands in the description; fields follow the Jira order', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		const d = dialog(page);
		await expect(d.getByLabel('Environment')).toHaveCount(0);
		// Jira's order: Space, Work type, Status, Summary, Description, Attachments, then the details.
		const order = await d.locator('.field-label').allInnerTexts();
		const names = order.map((t) => t.replace(/\s*\*$/, '').replace(' (required)', '').trim());
		expect(names.slice(0, 5)).toEqual(['Space', 'Work type', 'Status', 'Summary', 'Description']);
		expect(names.slice(5)).toEqual(['Attachments', 'Assignee', 'Labels', 'Parent', 'Sprint', 'Story points', 'Reporter', 'Priority', 'Due date', 'Components', 'Fix versions', 'Linked items']);
		await d.getByLabel('Work type').selectOption('Bug');
		await expect(d.getByLabel('Environment')).toBeVisible();
		await d.getByLabel('Summary (required)').fill('Board scrolls to the top after a drag');
		await d.getByLabel('Environment').fill('Safari 18, macOS 15');
		await d.getByRole('button', { name: 'Assign to me' }).click();
		await d.getByLabel('Components').selectOption(['auth']);
		await d.getByLabel('Fix versions').selectOption('v0.2');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();
		const it = await mockItem(page, 'APP-26');
		expect(it.type).toBe('Bug');
		expect(it.body).toContain('**Environment**\nSafari 18, macOS 15');
		// The untouched steps template is not saved.
		expect(it.body).not.toContain('Steps to reproduce');
		expect(it.labels.map((l: { name: string }) => l.name)).toEqual(['component:auth']);
		expect(it.milestone).toBe('v0.2');
		expect(it.assignees.map((a: { login: string }) => a.login)).toEqual(['alex-dev']);
	});

	test('F08-H7 Sub-task: Parent is required; Epic hides Parent', async ({ page }) => {
		await gotoBoard(page);
		await page.keyboard.press('c');
		const d = dialog(page);
		await d.getByLabel('Work type').selectOption('Epic');
		await expect(d.getByLabel(/^Parent/)).toHaveCount(0);
		await d.getByLabel('Work type').selectOption('Subtask');
		await expect(d.getByLabel('Parent (required)')).toBeVisible();
		await d.getByLabel('Summary (required)').fill('Write the migration');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d.getByRole('alert')).toHaveText('A sub-task needs a parent. Choose one.');
		await expect(d).toBeVisible();
		expect(await mockItem(page, 'APP-26')).toBeNull();
		await d.getByLabel('Parent (required)').selectOption({ label: 'APP-7 Redirect loop after the token expires' });
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();
		const it = await mockItem(page, 'APP-26');
		expect(it.type).toBe('Subtask');
		expect(it.parentId).toBe('I_7');
	});
});
