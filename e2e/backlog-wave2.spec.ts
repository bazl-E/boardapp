// Board wave 2 on the backlog: toolbar, sprint headers, select all, send to top or bottom, bulk status and
// labels, bulk edit with review, close as not planned and delete, inline edit, epic and version panels,
// item count estimation, insights (workload), right-click menu.
import type { Page } from '@playwright/test';
import { test, expect, gotoBacklog, row, seedWith, SPACE, drag, mockItem } from './fixtures';

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Bulk actions' });
const keysIn = async (page: Page, name: string) =>
	(await region(page, name).locator('[data-row-id] a').evaluateAll((els) => els.map((e) => e.querySelector('.font-mono')?.textContent?.trim() ?? ''))).filter(Boolean);

test.describe('backlog wave 2', () => {
	test('BW-1 toolbar: Version and Epic dropdowns, insights, view settings, actions', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'Epic', exact: true }).click();
		await page.getByRole('checkbox', { name: /APP-1 Sign-in and accounts/ }).check();
		await expect(page).toHaveURL(/epic=/);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'Version', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Insights' }).click();
		const ins = page.getByRole('region', { name: 'Insights' });
		await expect(ins.getByRole('list', { name: 'Workload by assignee' })).toBeVisible();
		await expect(ins).toContainText('Sprint progress');
		await page.getByRole('button', { name: 'View settings' }).click();
		await page.getByRole('checkbox', { name: 'Estimate' }).uncheck();
		await page.keyboard.press('Escape');
		await expect(region(page, 'Backlog').getByTestId('row-points')).toHaveCount(0);
		await page.reload();
		await expect(region(page, 'Backlog').getByTestId('row-points')).toHaveCount(0);
		await page.getByRole('button', { name: 'Backlog actions' }).click();
		await expect(page.getByRole('menuitem', { name: 'Collapse all' })).toBeVisible();
	});

	test('BW-2 sprint header: select all, three pills, work item count', async ({ page }) => {
		await gotoBacklog(page);
		const bl = region(page, 'Backlog');
		await expect(bl).toContainText(/\(\d+ work items\)/);
		await expect(bl.getByRole('img', { name: /^Story points: \d+ to do, \d+ in progress, \d+ done$/ })).toBeVisible();
		await bl.getByRole('checkbox', { name: 'Select all in Backlog' }).check();
		const n = (await keysIn(page, 'Backlog')).length;
		await expect(bar(page)).toContainText(`${n} selected`);
	});

	test('BW-3 item count estimation shows counts in the pills', async ({ page }) => {
		await seedWith(page, `m.spaces.get('sp_app').config.boards[0].estimation = 'count';`);
		await page.goto(`/s/${SPACE}/backlog`);
		await expect(region(page, 'Backlog').getByRole('img', { name: /^Work items: / })).toBeVisible();
	});

	test('BW-4 send selected to the top and the bottom', async ({ page }) => {
		await gotoBacklog(page);
		const before = await keysIn(page, 'Backlog');
		const last = before.at(-1)!;
		await row(page, last).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'Send to top' }).click();
		await expect.poll(async () => (await keysIn(page, 'Backlog'))[0]).toBe(last);
		const first = (await keysIn(page, 'Backlog'))[0]!;
		await row(page, first).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'Send to bottom' }).click();
		await expect.poll(async () => (await keysIn(page, 'Backlog')).at(-1)).toBe(first);
	});

	test('BW-5 bulk status and bulk labels with a review step', async ({ page }) => {
		await gotoBacklog(page);
		const [a, b] = await keysIn(page, 'Backlog');
		await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
		await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByLabel('Set status').selectOption({ label: 'In Progress' });
		await expect(page.getByText('Status: 2 items updated')).toBeVisible();

		await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
		await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'Edit labels or people…' }).click();
		const d = page.getByRole('dialog', { name: 'Bulk edit 2 items' });
		await d.getByRole('radio', { name: 'Add' }).check();
		await d.getByLabel('Labels, separated by commas').fill('wave2');
		await d.getByRole('button', { name: 'Review' }).click();
		const r = page.getByRole('dialog', { name: 'Review the changes' });
		await expect(r.getByRole('list', { name: 'Changes' }).getByRole('listitem')).toHaveCount(2);
		await expect(r).toContainText('Adds wave2');
		await r.getByRole('button', { name: 'Apply changes' }).click();
		await expect(page.getByText('Labels: 2 items updated')).toBeVisible();
		// Rows show two labels at most, so check the stored labels of both items.
		for (const k of [a!, b!]) await expect.poll(async () => ((await mockItem(page, k)).labels as { name: string }[]).map((l) => l.name)).toContain('wave2');
	});

	test('BW-6 close as not planned, then delete (admin)', async ({ page }) => {
		await gotoBacklog(page);
		const [a, b] = await keysIn(page, 'Backlog');
		await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
		await page.getByRole('menuitem', { name: 'Close as not planned' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Close items' }).click();
		await expect(page.getByText('Closed as not planned: 1 item')).toBeVisible();

		await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
		await page.getByRole('menuitem', { name: 'Delete' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
		await expect(page.getByText('Deleted: 1 item')).toBeVisible();
		await expect(row(page, b!)).toHaveCount(0);
	});

	test('BW-7 inline edit: double-click the summary, right-click for estimate', async ({ page }) => {
		await gotoBacklog(page);
		const [a] = await keysIn(page, 'Backlog');
		await row(page, a!).dblclick();
		const f = page.getByRole('form', { name: `Edit Summary of ${a}` });
		await f.getByLabel('Summary').fill('Renamed inline');
		await f.getByLabel('Summary').press('Enter');
		await expect(row(page, a!)).toContainText('Renamed inline');

		await row(page, a!).click({ button: 'right' });
		await page.getByRole('menu', { name: `${a} actions` }).getByRole('menuitem', { name: 'Change estimate' }).click();
		const e = page.getByRole('form', { name: `Edit Estimate of ${a}` });
		await e.getByLabel('Estimate').fill('8');
		await e.getByRole('button', { name: 'Save' }).click();
		await expect(row(page, a!).getByTestId('row-points')).toHaveText('8');

		// Escape cancels.
		await row(page, a!).dblclick();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('form', { name: `Edit Summary of ${a}` })).toHaveCount(0);
	});

	test('BW-8 right-click menu: send to top and move to a sprint', async ({ page }) => {
		await gotoBacklog(page);
		const keys = await keysIn(page, 'Backlog');
		const last = keys.at(-1)!;
		await row(page, last).click({ button: 'right' });
		const m = page.getByRole('menu', { name: `${last} actions` });
		await expect(m.getByRole('menuitem', { name: 'Open' })).toBeVisible();
		await m.getByRole('menuitem', { name: 'Send to top' }).click();
		await expect.poll(async () => (await keysIn(page, 'Backlog'))[0]).toBe(last);
		await row(page, last).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Move to APP Sprint 2' }).click();
		await expect(row(region(page, 'APP Sprint 2'), last)).toBeVisible();
	});

	test('BW-9 epic panel filters by epic and creates epics; version panel lists versions', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'View settings' }).click();
		await page.getByRole('checkbox', { name: 'Epic panel' }).check();
		await page.getByRole('checkbox', { name: 'Version panel' }).check();
		await page.keyboard.press('Escape');
		const ep = page.getByRole('region', { name: 'Epics' });
		await ep.getByRole('button', { name: /Sign-in and accounts/ }).click();
		await expect(page).toHaveURL(/epic=/);
		await ep.getByRole('button', { name: 'All work' }).click();
		await expect(page).not.toHaveURL(/epic=/);
		await ep.getByRole('textbox', { name: 'New epic name' }).fill('Wave two epic');
		await ep.getByRole('textbox', { name: 'New epic name' }).press('Enter');
		await expect(ep.getByRole('button', { name: /Wave two epic/ })).toBeVisible();
		await expect(page.getByRole('region', { name: 'Versions' })).toBeVisible();
	});

	test('BW-10 empty sprint shows a dashed box', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'Backlog actions' }).click();
		await page.getByRole('menuitem', { name: 'Create sprint' }).click();
		await expect(page.getByTestId('empty-sprint').first()).toBeVisible();
	});

	test('BW-11 drag several selected rows into a sprint at once', async ({ page }) => {
		await gotoBacklog(page);
		const [a, b] = await keysIn(page, 'Backlog');
		await row(page, a!).click({ modifiers: ['ControlOrMeta'] });
		await row(page, b!).click({ modifiers: ['ControlOrMeta'] });
		const target = row(region(page, 'APP Sprint 2'), (await keysIn(page, 'APP Sprint 2'))[0]!);
		await drag(page, row(page, a!), target, 'bottom');
		await expect(page.getByText('Moved 2 items')).toBeVisible();
		await expect(row(region(page, 'APP Sprint 2'), a!)).toBeVisible();
		await expect(row(region(page, 'APP Sprint 2'), b!)).toBeVisible();
	});

	test('BW-12 drop a row on an epic in the epic panel to set its parent', async ({ page }) => {
		await gotoBacklog(page);
		await page.getByRole('button', { name: 'View settings' }).click();
		await page.getByRole('checkbox', { name: 'Epic panel' }).check();
		await page.keyboard.press('Escape');
		const [a] = await keysIn(page, 'Backlog');
		const epic = page.getByRole('region', { name: 'Epics' }).getByRole('button', { name: /Sign-in and accounts/ });
		await drag(page, row(page, a!), epic);
		await expect(page.getByText('Added to Sign-in and accounts')).toBeVisible();
		expect((await mockItem(page, a!)).parentId).toBeTruthy();
	});
});
