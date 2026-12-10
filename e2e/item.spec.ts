// F06 (comment part), F09, F10: the work item side panel and full page.
import type { Page } from '@playwright/test';
import { test, expect, confirmDialog, gotoBoard, card, panel, mockItem, SPACE } from './fixtures';

async function openItem(page: Page, key: string) {
	await gotoBoard(page);
	await card(page, key).click();
	const p = panel(page, key);
	await expect(p).toBeVisible();
	// Wait for the detail (the Watch button only shows once it has loaded).
	await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
	return p;
}

test.describe('F06/F09/F10 work item panel', () => {
	test('F06-H5 edit the title inline', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('button', { name: 'Redirect loop after the token expires' }).click();
		const input = p.getByRole('textbox', { name: 'Title' });
		await input.fill('Redirect loop after the GitHub token expires');
		await input.press('Enter');
		await expect(p.getByRole('heading', { level: 1 })).toHaveText('Redirect loop after the GitHub token expires');
		await expect(card(page, 'APP-7')).toHaveAccessibleName(/Redirect loop after the GitHub token expires/);
		await expect.poll(async () => (await mockItem(page, 'APP-7')).title).toBe('Redirect loop after the GitHub token expires');
	});

	test('F06-E3 Escape while editing the title cancels the edit', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('button', { name: 'Redirect loop after the token expires' }).click();
		await p.getByRole('textbox', { name: 'Title' }).fill('Should not be saved');
		await page.keyboard.press('Escape');
		await page.waitForTimeout(500);
		await page.screenshot({ path: 'e2e/artifacts/BUG-03.png' });
		await expect(p.getByRole('heading', { level: 1 })).toHaveText('Redirect loop after the token expires', { timeout: 2000 });
		await expect(p).toBeVisible();
		expect((await mockItem(page, 'APP-7')).title).toBe('Redirect loop after the token expires');
	});

	test('F06-H6 edit the description (Markdown)', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('button', { name: /When the GitHub token expires/ }).click();
		const ta = p.getByRole('textbox', { name: 'Description' });
		await ta.fill('New **bold** description');
		await p.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(p.locator('strong', { hasText: 'bold' })).toBeVisible();
		expect((await mockItem(page, 'APP-7')).body).toBe('New **bold** description');
	});

	test('F06-H7 change status from the panel', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('button', { name: /^Status: To Do/ }).click();
		await p.getByRole('menuitem', { name: 'In Review' }).click();
		await expect(p.getByRole('button', { name: /^Status: In Review/ })).toBeVisible();
		await expect(page.getByRole('region', { name: /^In Progress ?,/ }).getByRole('link', { name: /^APP-7,/ })).toBeVisible();
		// The activity tab records the change.
		await p.getByRole('tab', { name: 'History' }).click();
		await expect(p.getByText('from To Do to In Review')).toBeAttached();
	});

	test('F06-H8 priority, assign to me, labels, points, sprint', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('combobox', { name: /^Priority/ }).selectOption({ label: 'Low' });
		await p.getByRole('button', { name: 'Assign to me' }).click();
		await expect(p.getByRole('button', { name: 'Unassign alex-dev' })).toBeVisible();
		const labels = p.getByRole('textbox', { name: 'Add a label' });
		await labels.fill('ux');
		await labels.press('Enter');
		await p.getByRole('spinbutton', { name: /^Story points/ }).fill('8');
		await p.getByRole('spinbutton', { name: /^Story points/ }).press('Tab');
		await expect.poll(async () => {
			const it = await mockItem(page, 'APP-7');
			return { pr: it.priorityId, who: it.assignees.map((a: { login: string }) => a.login).sort(), labels: it.labels.map((l: { name: string }) => l.name).sort(), pts: it.points };
		}).toEqual({ pr: 'pr_low', who: ['alex-dev', 'sam-ortiz'], labels: ['backend', 'flagged', 'ux'], pts: 8 });
		await expect(card(page, 'APP-7')).toHaveAccessibleName(/Low priority, assigned to Sam Ortiz and Alex Moreno, 8 points, flagged/);
		// Moving it to the next sprint takes it off the board.
		await p.getByRole('combobox', { name: /^Sprint/ }).selectOption({ label: 'APP Sprint 2' });
		await expect.poll(async () => (await mockItem(page, 'APP-7')).sprintId).toBe('it_2');
		await expect(card(page, 'APP-7')).toBeHidden();
	});

	test('F09-H1 add a sub-task and see the progress count', async ({ page }) => {
		const p = await openItem(page, 'APP-12');
		await expect(p.getByText('1 of 3 done')).toBeVisible();
		await p.getByRole('button', { name: 'Add sub-task' }).click();
		await p.getByRole('textbox', { name: 'Sub-task title' }).fill('Write the filter tests');
		await p.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(p.getByText('1 of 4 done')).toBeVisible();
		await expect(p.getByText('Write the filter tests')).toBeVisible();
		await expect(card(page, 'APP-12').locator('..')).toContainText('1/4'); // the card box around the link
		const it = await mockItem(page, 'APP-26');
		expect([it.type, it.parentId, it.sprintId]).toEqual(['Subtask', 'I_12', 'it_1']);
	});

	test('F10-H1 add and remove a blocked-by link', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('button', { name: 'Add a link' }).click();
		await p.getByRole('menuitem', { name: 'Is blocked by…' }).click();
		await p.getByRole('textbox', { name: 'Search by key or title' }).fill('APP-10');
		await p.getByRole('button', { name: /APP-10/ }).click();
		await expect(p.getByRole('heading', { name: 'Blocked by' })).toBeVisible();
		await expect(p.getByRole('link', { name: 'APP-10' })).toBeVisible();
		expect((await mockItem(page, 'APP-7')).blockedBy).toEqual(['I_10']);
		await p.getByRole('button', { name: 'Remove link to APP-10' }).click();
		await expect(p.getByText('No linked items.')).toBeVisible();
		expect((await mockItem(page, 'APP-7')).blockedBy).toEqual([]);
	});

	test('F10-H2 flag and unflag from the panel', async ({ page }) => {
		const p = await openItem(page, 'APP-9');
		await p.getByRole('button', { name: 'Flag', exact: true }).click();
		// Jira asks for an optional comment; leaving it empty just flags.
		await page.getByRole('dialog', { name: 'Add a flag to APP-9' }).getByRole('button', { name: 'Add flag' }).click();
		await expect(card(page, 'APP-9')).toHaveAccessibleName(/flagged/);
		await p.getByRole('button', { name: 'Remove flag' }).click();
		await expect(card(page, 'APP-9')).not.toHaveAccessibleName(/flagged/);
	});

	test('F06-H9 comment: add, edit, delete', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('textbox', { name: 'New comment' }).fill('Fixed in the **next** build 👍');
		await p.getByRole('button', { name: 'Comment', exact: true }).click();
		await expect(p.getByText('Fixed in the next build 👍')).toBeVisible();
		await expect(p.getByRole('textbox', { name: 'New comment' })).toHaveValue('');

		const mine = p.getByRole('listitem').filter({ hasText: 'Fixed in the next build' });
		await mine.getByRole('button', { name: 'Edit' }).click();
		await p.getByRole('textbox', { name: 'Edit comment' }).fill('Fixed in build 42');
		await p.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(p.getByText('Fixed in build 42')).toBeVisible();

		// Someone else's comment cannot be edited or deleted.
		const theirs = p.getByRole('listitem').filter({ hasText: 'I can reproduce this' });
		await expect(theirs.getByRole('button', { name: 'Edit' })).toHaveCount(0);

		const edited = p.getByRole('listitem').filter({ hasText: 'Fixed in build 42' });
		await edited.getByRole('button', { name: 'Delete' }).click();
		const dlg = confirmDialog(page, 'Delete this comment?');
		// Cancel keeps the comment; Delete comment removes it.
		await dlg.getByRole('button', { name: 'Cancel' }).click();
		await expect(dlg).toBeHidden();
		await expect(p.getByText('Fixed in build 42')).toBeVisible();
		await edited.getByRole('button', { name: 'Delete' }).click();
		await dlg.getByRole('button', { name: 'Delete comment' }).click();
		await expect(p.getByText('Fixed in build 42')).toBeHidden();
	});

	test('F06-E4 an empty comment cannot be posted', async ({ page }) => {
		const p = await openItem(page, 'APP-7');
		await p.getByRole('textbox', { name: 'New comment' }).fill('   ');
		await expect(p.getByRole('button', { name: 'Comment', exact: true })).toBeDisabled();
	});

	test('F06-H10 close with a resolution', async ({ page }) => {
		const p = await openItem(page, 'APP-9');
		await p.getByRole('button', { name: 'Close with a resolution' }).click();
		await p.getByRole('menuitem', { name: "Won't do" }).click();
		await expect(p.getByText("Resolved: won't do")).toBeVisible();
		const it = await mockItem(page, 'APP-9');
		expect([it.state, it.stateReason]).toEqual(['CLOSED', 'NOT_PLANNED']);
	});

	test('F06-H11 close as a duplicate of another item', async ({ page }) => {
		const p = await openItem(page, 'APP-14');
		await p.getByRole('button', { name: 'Close with a resolution' }).click();
		await p.getByRole('menuitem', { name: 'Duplicate of…' }).click();
		await p.getByRole('textbox', { name: 'Search by key or title' }).fill('APP-12');
		await p.getByRole('button', { name: /APP-12/ }).click();
		await expect(p.getByText('Resolved: duplicate')).toBeVisible();
	});

	test('F06-H12 full-page view by URL', async ({ page }) => {
		await page.goto(`/s/${SPACE}/item/7`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Redirect loop after the token expires');
		await expect(page).toHaveTitle(/APP-7 Redirect loop/);
		await expect(page.getByRole('complementary', { name: 'Details' })).toBeVisible();
		await expect(page.getByText('I can reproduce this on the staging build.')).toBeVisible();
		// The panel's "Open full page" link goes to the same place.
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		await panel(page, 'APP-7').getByRole('link', { name: 'Open full page' }).click();
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/item/7$`));
	});
});
