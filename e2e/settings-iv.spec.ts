// Space settings (Priorities, Labels), the theme switch, a Kanban space, and editing / deleting a future sprint.
import { test, expect, confirmDialog, gotoBacklog, SPACE, SID } from './fixtures';
import type { Page } from '@playwright/test';

async function mockSpace(page: Page) {
	return page.evaluate((sid) => {
		const m = (window as unknown as { __mock: { spaces: Map<string, { priorities: { id: string; name: string; color: string }[]; labels: { name: string; color: string }[]; items: { key: string; priorityId: string | null }[]; sprints: { title: string; goal?: string | null }[] }> } }).__mock;
		return JSON.parse(JSON.stringify(m.spaces.get(sid)));
	}, SID);
}

test.describe('space settings: priorities', () => {
	test('PR-1 add, rename, recolour, reorder and delete with a move-to choice', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/priorities`);
		await expect(page.getByRole('heading', { level: 1, name: 'Priorities' })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Space settings' }).getByRole('link', { name: 'Priorities' })).toHaveAttribute('aria-current', 'page');
		const list = page.getByRole('list', { name: 'Priority list' });
		await expect(list.getByRole('listitem')).toHaveCount(5);
		// Rename and recolour Lowest, move it above Low.
		await page.getByLabel('Priority 5 name').fill('Trivial');
		await page.getByLabel('Colour of Trivial').selectOption('PURPLE');
		await page.getByRole('button', { name: 'Move Trivial up' }).click();
		// Add a new one at the end.
		await page.getByRole('button', { name: 'Add priority' }).click();
		await page.getByLabel('Priority 6 name').fill('Blocker');
		await page.getByLabel('Colour of Blocker').selectOption('RED');
		// Delete Medium; its items move to High.
		const before = (await mockSpace(page)).items.filter((x: { priorityId: string | null }) => x.priorityId === 'pr_medium').length;
		expect(before).toBeGreaterThan(0);
		await page.getByRole('button', { name: 'Delete Medium' }).click();
		const dlg = page.getByRole('dialog', { name: 'Delete Medium' });
		await dlg.getByLabel('Move its items to').selectOption({ label: 'High' });
		await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
		await expect(page.getByText(/delete Medium, its items move to High/)).toBeVisible();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Priorities saved')).toBeVisible();
		const s = await mockSpace(page);
		expect(s.priorities.map((p: { name: string }) => p.name)).toEqual(['Highest', 'High', 'Trivial', 'Low', 'Blocker']);
		expect(s.priorities.find((p: { name: string }) => p.name === 'Trivial').color).toBe('PURPLE');
		expect(s.items.filter((x: { priorityId: string | null }) => x.priorityId === 'pr_medium')).toHaveLength(0);
	});

	test('PR-2 names must be filled in and different', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/priorities`);
		await page.getByLabel('Priority 2 name').fill('Highest');
		await expect(page.getByRole('alert')).toContainText('Priority names must be different.');
		await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
		await page.getByRole('button', { name: 'Discard' }).click();
		await expect(page.getByLabel('Priority 2 name')).toHaveValue('High');
	});

	test('PR-3 set a default priority: new items without one get it, and it can be cleared', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/priorities`);
		await page.getByRole('button', { name: 'Set Low as default' }).click();
		await expect(page.getByTestId('default-priority')).toHaveCount(1);
		await expect(page.getByRole('list', { name: 'Priority list' }).getByRole('listitem').filter({ has: page.getByTestId('default-priority') })).toContainText('items');
		await expect.poll(async () => (await page.evaluate((sid) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { config: { defaultPriority?: string | null } }> } }).__mock;
			return m.spaces.get(sid)!.config.defaultPriority ?? null;
		}, SID))).toBe('pr_low');
		await page.keyboard.press('c');
		const dlg = page.getByRole('dialog', { name: /Create/ });
		await expect(dlg.getByLabel('Priority')).toContainText('Default (Low)');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Clear Low as default' }).click();
		await expect(page.getByTestId('default-priority')).toHaveCount(0);
	});
});

test.describe('space settings: labels', () => {
	test('LB-1 create, rename and recolour, delete', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/labels`);
		await expect(page.getByRole('heading', { level: 1, name: 'Labels' })).toBeVisible();
		await page.getByRole('textbox', { name: 'New label', exact: true }).fill('needs-design');
		await page.getByLabel('New label colour').fill('#123456');
		await page.getByRole('button', { name: 'Create label' }).click();
		await expect(page.getByText('Label needs-design created')).toBeVisible();
		const list = page.getByRole('list', { name: 'Labels' });
		await expect(list.getByText('needs-design')).toBeVisible();
		await list.getByRole('button', { name: 'Edit needs-design' }).click();
		await list.getByLabel('New name for needs-design').fill('design-review');
		await list.getByLabel('Colour of needs-design').fill('#abcdef');
		await list.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('Label needs-design renamed to design-review')).toBeVisible();
		let s = await mockSpace(page);
		expect(s.labels.find((l: { name: string }) => l.name === 'design-review')?.color).toBe('abcdef');
		await list.getByRole('button', { name: 'Delete design-review' }).click();
		await confirmDialog(page, 'Delete the label design-review?').getByRole('button', { name: 'Delete label' }).click();
		await expect(page.getByText('Label design-review deleted')).toBeVisible();
		s = await mockSpace(page);
		expect(s.labels.some((l: { name: string }) => l.name === 'design-review')).toBe(false);
		// Field labels are not listed here.
		await expect(list.getByText('flagged', { exact: true })).toHaveCount(0);
	});
});

test.describe('theme switch', () => {
	test('TH-1 dark, light and system are saved per browser', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		const html = page.locator('html');
		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitemradio', { name: 'Dark' }).click();
		await expect(html).toHaveAttribute('data-theme', 'dark');
		const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
		await page.reload();
		await expect(html).toHaveAttribute('data-theme', 'dark');
		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
		await page.getByRole('menuitemradio', { name: 'Light' }).click();
		await expect(html).toHaveAttribute('data-theme', 'light');
		expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(bg);
		await page.getByRole('menuitemradio', { name: 'Match the system' }).click();
		await expect(html).not.toHaveAttribute('data-theme', /.+/);
		await page.reload();
		await expect(html).not.toHaveAttribute('data-theme', /.+/);
	});
});

test.describe('Kanban space and future sprints', () => {
	test('KB-1 create a Kanban space and use its board', async ({ page }) => {
		await page.goto('/spaces/new');
		await page.getByRole('combobox', { name: /Owner/ }).selectOption('acme');
		await page.getByRole('checkbox', { name: /acme\/web/ }).check();
		await page.getByRole('textbox', { name: 'Space name' }).fill('Web flow');
		await page.getByRole('textbox', { name: 'Key' }).fill('WEB');
		await page.getByRole('radio', { name: /Kanban/ }).click();
		await page.getByRole('button', { name: 'Create space' }).click();
		await expect(page).toHaveURL(/\/s\/WEB\/board$/, { timeout: 15_000 });
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		// Create an item from the board and see it in the first column.
		await page.keyboard.press('c');
		const dlg = page.getByRole('dialog', { name: 'Create work item' });
		await dlg.getByLabel('Summary (required)').fill('First flow item');
		await dlg.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(dlg).toBeHidden();
		await expect(page.getByRole('link', { name: /^WEB-\d+, First flow item/ })).toBeVisible();
	});

	test('SP-1 edit and delete a future sprint from the sprint menu', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'APP Sprint 2 actions' }).click();
		await page.getByRole('menuitem', { name: 'Edit sprint' }).click();
		const dlg = page.getByRole('dialog', { name: 'Edit sprint' });
		await dlg.getByLabel('Sprint name').fill('APP Sprint 2b');
		await dlg.getByLabel('Sprint goal').fill('Ship attachments');
		await dlg.getByRole('button', { name: 'Save' }).click();
		await expect(dlg).toBeHidden();
		await expect(page.getByText('APP Sprint 2b').first()).toBeVisible();
		await expect.poll(async () => (await mockSpace(page)).sprints.map((s: { title: string }) => s.title)).toContain('APP Sprint 2b');
		await page.getByRole('button', { name: 'APP Sprint 2b actions' }).click();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		await confirmDialog(page, 'Delete APP Sprint 2b?').getByRole('button', { name: 'Delete sprint' }).click();
		await expect(page.getByRole('button', { name: 'APP Sprint 2b actions' })).toHaveCount(0);
		await expect.poll(async () => (await mockSpace(page)).sprints.map((s: { title: string }) => s.title)).not.toContain('APP Sprint 2b');
	});

	test('SP-2 delete an empty future sprint: the in-app dialog asks first, Cancel keeps it, Delete removes it', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'Backlog actions' }).click();
		await page.getByRole('menuitem', { name: 'Create sprint' }).click();
		const actions = page.getByRole('button', { name: 'APP Sprint 4 actions' });
		await expect(actions).toBeVisible();

		// Cancel (the focused, safe button) keeps the sprint.
		await actions.click();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		const dlg = confirmDialog(page, 'Delete APP Sprint 4?');
		await expect(dlg).toContainText('Its work items go back to the backlog.');
		await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
		await dlg.getByRole('button', { name: 'Cancel' }).click();
		await expect(dlg).toBeHidden();
		await expect(actions).toBeVisible();
		expect((await mockSpace(page)).sprints.map((s: { title: string }) => s.title)).toContain('APP Sprint 4');

		// Escape cancels too.
		await actions.click();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		await expect(dlg).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dlg).toBeHidden();
		await expect(actions).toBeVisible();

		// So does a click on the backdrop.
		await actions.click();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		await expect(dlg).toBeVisible();
		await page.mouse.click(8, 8);
		await expect(dlg).toBeHidden();
		await expect(actions).toBeVisible();

		// Delete sprint removes it.
		await actions.click();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		await dlg.getByRole('button', { name: 'Delete sprint' }).click();
		await expect(actions).toHaveCount(0);
		await expect.poll(async () => (await mockSpace(page)).sprints.map((s: { title: string }) => s.title)).not.toContain('APP Sprint 4');
	});
});
