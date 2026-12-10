// Jira-parity keyboard shortcuts: j and k walk work items, i assigns to me, m jumps to the comment box,
// . opens the actions menu, Esc closes the panel. Also the item view's Jira layout (breadcrumb, Details, Activity tabs).
import { test, expect, gotoBoard, gotoBacklog, card, panel, mockItem } from './fixtures';

test.describe('Jira parity: shortcuts and item layout', () => {
	test('KB-1 j and k open the next and previous card on the board; Esc closes the panel', async ({ page }) => {
		await gotoBoard(page);
		const first = page.getByRole('region', { name: /^To Do ?,/ }).getByRole('link').first();
		const firstKey = ((await first.getAttribute('aria-label')) ?? '').split(',')[0]!;
		await page.keyboard.press('j');
		await expect(panel(page, firstKey)).toBeVisible();
		await page.keyboard.press('j');
		await expect(panel(page, firstKey)).toBeHidden();
		await page.keyboard.press('k');
		await expect(panel(page, firstKey)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('complementary', { name: /details$/ })).toHaveCount(0);
	});

	test('KB-2 i assigns to me, m focuses the comment box, . opens the actions menu', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await page.keyboard.press('i');
		await expect(p.getByRole('button', { name: 'Unassign alex-dev' })).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-7')).assignees.map((a: { login: string }) => a.login)).toContain('alex-dev');
		await page.keyboard.press('m');
		await expect(p.getByRole('textbox', { name: 'New comment' })).toBeFocused();
		await p.getByRole('textbox', { name: 'New comment' }).blur();
		await page.keyboard.press('.');
		await expect(p.getByRole('menuitem', { name: 'Add a flag' })).toBeHidden();
		await expect(p.getByRole('menuitem', { name: 'Remove the flag' })).toBeVisible();
	});

	test('KB-3 item view: breadcrumb with the parent, Details in Jira order, All / Comments / History', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		const crumbs = p.getByRole('navigation', { name: 'Breadcrumb' });
		await expect(crumbs.getByRole('link', { name: 'APP-1' })).toBeVisible();
		await expect(crumbs).toContainText('APP-7');
		const details = p.getByRole('complementary', { name: 'Details' });
		const names = (await details.locator('.field-label').allInnerTexts()).map((t) => t.trim());
		expect(names).toEqual(['Assignee', 'Labels', 'Parent', 'Sprint', 'Story points', 'Reporter', 'Priority', 'Due date', 'Components', 'Fix versions', 'Affects versions', 'Start date', 'Time tracking']);
		await details.getByRole('button', { name: 'Details' }).click();
		await expect(details.locator('.field-label')).toHaveCount(0);
		await details.getByRole('button', { name: 'Details' }).click();
		await details.getByLabel('Fix versions').selectOption('v0.2');
		await expect.poll(async () => (await mockItem(page, 'APP-7')).milestone).toBe('v0.2');
		for (const t of ['All', 'Comments', 'History']) await expect(p.getByRole('tab', { name: t })).toBeVisible();
		await p.getByRole('tab', { name: 'All' }).click();
		await expect(p.getByText('I can reproduce this on the staging build.')).toBeVisible();
		await expect(p.getByText('created this item')).toBeVisible();
	});

	test('KB-4 j opens the first backlog item', async ({ page }) => {
		await gotoBacklog(page);
		await page.keyboard.press('j');
		await expect(page.getByRole('complementary', { name: /details$/ })).toBeVisible();
	});
});
