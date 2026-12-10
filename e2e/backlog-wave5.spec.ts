// Wave 5 batch D, backlog (mock): row menu extras (flag, move up or down, split), empty sprints and density,
// sprint commitment and work types, epic reorder, bulk due date, parent and "Send notifications", and sprint
// times with automatic start and complete.
import type { Page } from '@playwright/test';
import { expect, gotoBacklog, mockConfig, mockItem, row, seedWith, test } from './fixtures';

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Bulk actions' });
const keysIn = async (page: Page, name: string) =>
	(await region(page, name).locator('[data-row-id] a').evaluateAll((els) => els.map((e) => e.querySelector('.font-mono')?.textContent?.trim() ?? ''))).filter(Boolean);
const rowMenu = async (page: Page, key: string) => {
	await row(page, key).click({ button: 'right' });
	return page.getByRole('menu', { name: `${key} actions` });
};

test('BL5-1 row menu: flag, move down and up, split', async ({ page }) => {
	await gotoBacklog(page);
	const [a, b] = await keysIn(page, 'Backlog');
	await (await rowMenu(page, a!)).getByRole('menuitem', { name: 'Add flag' }).click();
	await expect.poll(async () => (await mockItem(page, a!)).flagged).toBe(true);

	await (await rowMenu(page, a!)).getByRole('menuitem', { name: 'Move down' }).click();
	await expect.poll(async () => (await keysIn(page, 'Backlog')).slice(0, 2)).toEqual([b, a]);
	await (await rowMenu(page, a!)).getByRole('menuitem', { name: 'Move up' }).click();
	await expect.poll(async () => (await keysIn(page, 'Backlog')).slice(0, 2)).toEqual([a, b]);

	await (await rowMenu(page, a!)).getByRole('menuitem', { name: 'Split…' }).click();
	await expect(page.getByRole('dialog', { name: `Split ${a}` })).toBeVisible();
});

test('BL5-2 view settings: hide empty sprints, compact rows', async ({ page }) => {
	await gotoBacklog(page);
	await page.getByRole('button', { name: 'Backlog actions' }).click();
	await page.getByRole('menuitem', { name: 'Create sprint' }).click();
	await expect(page.getByTestId('empty-sprint').first()).toBeVisible();

	await page.getByRole('button', { name: 'View settings' }).click();
	await page.getByRole('checkbox', { name: 'Show empty sprints' }).uncheck();
	await page.getByRole('radio', { name: 'Compact' }).check();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('empty-sprint')).toHaveCount(0);
	await expect(region(page, 'Backlog').locator('[data-density="compact"]').first()).toBeVisible();
	await page.reload();
	await expect(region(page, 'Backlog').locator('[data-density="compact"]').first()).toBeVisible();
});

test('BL5-3 insights show the commitment against now and the work type mix', async ({ page }) => {
	await seedWith(page, `const s = m.spaces.get('sp_app'); s.sprints.find((x) => x.id === 'it_1').committed = { points: 3, count: 1 }; m.syncSprintConfig(s);`);
	await gotoBacklog(page);
	await page.getByRole('button', { name: 'Insights' }).click();
	const ins = page.getByRole('region', { name: 'Insights' });
	await expect(ins.getByTestId('commitment')).toContainText(/Committed 3 points at the start, \d+ now \(\+\d+\)/);
	await expect(ins.getByRole('list', { name: 'Work types in the sprint' }).getByRole('listitem').first()).toBeVisible();
});

test('BL5-4 epics reorder with Alt+Down', async ({ page }) => {
	await gotoBacklog(page);
	await page.getByRole('button', { name: 'View settings' }).click();
	await page.getByRole('checkbox', { name: 'Epic panel' }).check();
	await page.keyboard.press('Escape');
	const epics = () => region(page, 'Epics').locator('[data-epic]').evaluateAll((els) => els.map((e) => e.getAttribute('data-epic')));
	const before = await epics();
	expect(before.length).toBeGreaterThan(1);
	await region(page, 'Epics').locator(`[data-epic="${before[0]}"]`).focus();
	await page.keyboard.press('Alt+ArrowDown');
	await expect(page.getByText(`${before[0]} moved`)).toBeVisible();
	await expect.poll(epics).toEqual([before[1], before[0], ...before.slice(2)]);
});

test('BL5-5 bulk due date, parent and the notifications switch', async ({ page }) => {
	await gotoBacklog(page);
	const [a, b] = await keysIn(page, 'Backlog');
	await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
	await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
	const notify = bar(page).getByRole('checkbox', { name: 'Send notifications' });
	await expect(notify).toBeChecked();
	await expect(notify).toHaveAccessibleDescription(/GitHub's own notifications cannot be turned off/);
	await notify.uncheck();

	await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
	await page.getByRole('menuitem', { name: 'Set due date…' }).click();
	const due = page.getByRole('dialog', { name: 'Due date for 2 items' });
	await due.getByLabel('Due date', { exact: true }).fill('2027-01-08');
	await due.getByRole('button', { name: 'Set due date' }).click();
	await expect.poll(async () => (await mockItem(page, a!)).dueDate).toBe('2027-01-08');
	// The mock API runs in the page (no network request to wait for): it records each batch's notify flag.
	expect(await page.evaluate(() => (window as unknown as { __mock: { batchNotify: (boolean | null)[] } }).__mock.batchNotify)).toContain(false);
	expect((await mockItem(page, b!)).dueDate).toBe('2027-01-08');

	// A finished bulk change clears the selection: pick the two rows again.
	await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
	await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
	await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
	await page.getByRole('menuitem', { name: 'Set parent…' }).click();
	const par = page.getByRole('dialog', { name: 'Parent for 2 items' });
	await par.getByLabel('Parent', { exact: true }).selectOption({ label: 'APP-1 Sign-in and accounts' });
	await par.getByRole('button', { name: 'Set parent' }).click();
	// Parents are set one item after the other: wait for both.
	const epicId = (await mockItem(page, 'APP-1')).id;
	await expect.poll(async () => (await mockItem(page, a!)).parentId).toBe(epicId);
	await expect.poll(async () => (await mockItem(page, b!)).parentId).toBe(epicId);
});

test('BL5-6 automatic sprint start needs an automation account', async ({ page }) => {
	await gotoBacklog(page);
	await page.getByRole('button', { name: 'APP Sprint 2 actions' }).click();
	await page.getByRole('menuitem', { name: 'Edit sprint' }).click();
	const dlg = page.getByRole('dialog', { name: 'Edit sprint' });
	await expect(dlg.getByRole('checkbox', { name: 'Start and complete automatically' })).toBeDisabled();
	await expect(dlg.getByTestId('auto-needs-actor')).toBeVisible();
});

test('BL5-7 a future sprint set to start and complete automatically, with times', async ({ page }) => {
	await seedWith(page, `const s = m.spaces.get('sp_app'); s.config.automation = { ...s.config.automation, actor: { login: 'alex-dev', consentedAt: '2026-12-01T00:00:00Z' } };`);
	await gotoBacklog(page);
	await page.getByRole('button', { name: 'APP Sprint 2 actions' }).click();
	await page.getByRole('menuitem', { name: 'Edit sprint' }).click();
	const dlg = page.getByRole('dialog', { name: 'Edit sprint' });
	await dlg.getByRole('checkbox', { name: 'Start and complete automatically' }).check();
	await expect(dlg.getByLabel('Start time (optional)')).toHaveValue('09:00');
	await expect(dlg.getByLabel('End time (optional)')).toHaveValue('17:00');
	await dlg.getByRole('button', { name: 'Save' }).click();
	await expect(dlg).toHaveCount(0);
	await expect(region(page, 'APP Sprint 2').getByTestId('sprint-auto')).toHaveText('Starts automatically');
	const meta = (await mockConfig(page)).config.sprints.it_2;
	expect(meta.auto).toBe(true);
	expect(meta.startAt).toBeTruthy();
	expect(meta.endAt).toBeTruthy();
});
