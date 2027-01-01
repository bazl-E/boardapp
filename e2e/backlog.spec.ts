// F04, F05, F07, F12: plan, start and complete sprints; bulk edit from the backlog.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBacklog, row, cardKeys, mockItem, drag, SPACE } from './fixtures';

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

/** An empty sprint's drop area: the list right above its "Plan this sprint" hint. */
const emptyZone = (sprint: Locator) => sprint.getByTestId('empty-sprint').locator('xpath=preceding-sibling::div[1]');

async function completeSprint1(page: Page, dest: 'Backlog' | 'APP Sprint 2' | 'A new sprint') {
	await region(page, 'APP Sprint 1').getByRole('button', { name: 'Complete sprint' }).click();
	const d = page.getByRole('dialog', { name: 'Complete APP Sprint 1' });
	await expect(d).toContainText('This sprint has 2 done items and 10 open items.');
	await d.getByLabel(/^Move open items to/).selectOption({ label: dest });
	await d.getByRole('button', { name: 'Complete sprint' }).click();
	await expect(d).toBeHidden();
	await expect(page.getByText('APP Sprint 1 completed')).toBeVisible();
}

test.describe('F04/F05/F07/F12 backlog and sprints', () => {
	test('F06-H0 backlog lists sprints and the backlog with counts and points', async ({ page }) => {
		await gotoBacklog(page);
		const s1 = region(page, 'APP Sprint 1');
		await expect(s1.getByText('Active')).toBeVisible();
		// Sub-tasks are not rows: the active sprint shows APP-4 to APP-12.
		await expect(s1).toContainText('(9 work items)');
		await expect(region(page, 'Backlog')).toContainText('(6 work items)');
		await expect(row(region(page, 'Backlog'), 'APP-19')).toBeVisible();
		await expect(region(page, 'APP Sprint 2').getByRole('button', { name: 'Start sprint' })).toBeDisabled();
	});

	test('F04-H1 create a sprint and drag items into it', async ({ page }) => {
		await gotoBacklog(page);
		await region(page, 'Backlog').getByRole('button', { name: 'Create sprint' }).click();
		const s4 = region(page, 'APP Sprint 4');
		await expect(s4).toBeVisible();
		await expect(s4).toContainText('(0 work items)');
		await drag(page, row(region(page, 'Backlog'), 'APP-19'), emptyZone(s4));
		await expect(row(s4, 'APP-19')).toBeVisible();
		await expect(s4).toContainText('(1 work item)');
		const it = await mockItem(page, 'APP-19');
		expect(it.sprintId).toMatch(/^it_/);
		expect(it.sprintId).not.toBe('it_2');
		// A second item, dropped below the first.
		await drag(page, row(region(page, 'Backlog'), 'APP-20'), row(s4, 'APP-19'), 'bottom');
		await expect(s4).toContainText('(2 work items)');
	});

	test('F04-H1b three rows dragged quickly in a row each land in the new sprint', async ({ page }) => {
		await gotoBacklog(page);
		await region(page, 'Backlog').getByRole('button', { name: 'Create sprint' }).click();
		const s4 = region(page, 'APP Sprint 4');
		await expect(s4).toContainText('(0 work items)');
		// No waiting between drags: each starts while the previous drop's write and refetch may still be landing.
		await drag(page, row(region(page, 'Backlog'), 'APP-19'), emptyZone(s4));
		await drag(page, row(region(page, 'Backlog'), 'APP-20'), row(s4, 'APP-19'), 'bottom');
		await drag(page, row(region(page, 'Backlog'), 'APP-21'), row(s4, 'APP-20'), 'bottom');
		await expect(s4).toContainText('(3 work items)');
		// Order within the sprint follows the library's would-be index; what matters here is that no drop was lost.
		await expect.poll(async () => (await s4.getByRole('link').allTextContents()).map((t) => t.match(/APP-\d+/)![0]).sort()).toEqual(['APP-19', 'APP-20', 'APP-21']);
		for (const k of ['APP-19', 'APP-20', 'APP-21']) expect((await mockItem(page, k)).sprintId).toBe((await mockItem(page, 'APP-19')).sprintId);
	});

	test('F04-H2 drag rows to rank within the backlog', async ({ page }) => {
		await gotoBacklog(page);
		const bl = region(page, 'Backlog');
		const keys = async () => (await bl.getByRole('link').allTextContents()).map((t) => t.match(/APP-\d+/)![0]);
		expect(await keys()).toEqual(['APP-19', 'APP-20', 'APP-21', 'APP-22', 'APP-23', 'APP-24']);
		await drag(page, row(bl, 'APP-23'), row(bl, 'APP-19'), 'top');
		await expect.poll(keys).toEqual(['APP-23', 'APP-19', 'APP-20', 'APP-21', 'APP-22', 'APP-24']);
		await page.reload();
		await expect.poll(keys).toEqual(['APP-23', 'APP-19', 'APP-20', 'APP-21', 'APP-22', 'APP-24']);
	});

	test('F07-H1 complete a sprint, open items go to the backlog', async ({ page }) => {
		await gotoBacklog(page);
		await completeSprint1(page, 'Backlog');
		await expect(region(page, 'APP Sprint 1')).toBeHidden();
		await expect(row(region(page, 'Backlog'), 'APP-7')).toBeVisible();
		await expect(region(page, 'Backlog')).toContainText('(14 work items)');
		expect((await mockItem(page, 'APP-4')).sprintId).toBe('it_1'); // done work stays in the closed sprint
		await page.goto(`/s/${SPACE}/board`);
		await expect(page.getByRole('heading', { name: 'No sprint is running' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Go to the backlog' })).toBeVisible();
	});

	test('F07-H2 complete a sprint, open items go to a new sprint', async ({ page }) => {
		await gotoBacklog(page);
		await completeSprint1(page, 'A new sprint');
		const s3 = region(page, 'APP Sprint 3');
		await expect(s3).toBeVisible();
		await expect(row(s3, 'APP-7')).toBeVisible();
		await expect(s3).toContainText('(8 work items)');
	});

	test('REV-02 completing into a new sprint follows the cursor and creates only one sprint', async ({ page }) => {
		await gotoBacklog(page);
		await page.evaluate(() => ((window as unknown as { __mock: { completeChunk: number } }).__mock.completeChunk = 4));
		await completeSprint1(page, 'A new sprint');
		const s3 = region(page, 'APP Sprint 3');
		await expect(s3).toContainText('(8 work items)');
		await expect(region(page, 'APP Sprint 4')).toHaveCount(0);
		const calls = await page.evaluate(() => (window as unknown as { __mock: { completeCalls: { destination: string; cursor: string | null }[] } }).__mock.completeCalls);
		expect(calls.length).toBeGreaterThan(1);
		expect(calls[0]).toEqual({ destination: 'new', cursor: null });
		for (const c of calls.slice(1)) expect([c.destination === 'new', c.cursor]).toEqual([false, expect.stringMatching(/^c\d+$/)]);
	});

	test('F05-H1 start a sprint: dialog fields, then the board shows it', async ({ page }) => {
		await gotoBacklog(page);
		await completeSprint1(page, 'Backlog');
		await region(page, 'APP Sprint 2').getByRole('button', { name: 'Start sprint' }).click();
		const d = page.getByRole('dialog', { name: 'Start sprint' });
		await expect(d).toContainText('3 items will be in this sprint.');
		await expect(d.getByLabel('Sprint name')).toHaveValue('APP Sprint 2');
		await d.getByLabel('Sprint name').fill('Billing sprint');
		await d.getByLabel(/^Duration/).selectOption({ label: '1 week' });
		// Like Jira, a sprint starts today by default (084901b); a 1-week sprint ends 6 days later.
		const t = new Date();
		const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
		await expect(d.getByLabel('Start date')).toHaveValue(iso(t));
		await expect(d.getByLabel('End date')).toHaveValue(iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 6)));
		await expect(d.getByLabel('End date')).toBeDisabled();
		await d.getByLabel(/^Duration/).selectOption({ label: 'Custom' });
		await d.getByLabel('End date').fill(iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 13)));
		await d.getByLabel('Sprint goal').fill('Take the first payment');
		await d.getByRole('button', { name: 'Start', exact: true }).click();
		await expect(d).toBeHidden();
		await expect(region(page, 'Billing sprint').getByText('Active')).toBeVisible();
		await page.getByRole('navigation', { name: 'Space' }).getByRole('link', { name: 'Active sprint', exact: true }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Billing sprint' })).toBeVisible();
		await expect(page.getByText('Goal: Take the first payment')).toBeVisible();
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-16', 'APP-17', 'APP-18']);
	});

	test('F05-E1 start sprint: an end date before the start is refused', async ({ page }) => {
		await gotoBacklog(page);
		await completeSprint1(page, 'Backlog');
		await region(page, 'APP Sprint 2').getByRole('button', { name: 'Start sprint' }).click();
		const d = page.getByRole('dialog', { name: 'Start sprint' });
		await d.getByLabel(/^Duration/).selectOption({ label: 'Custom' });
		await d.getByLabel('End date').fill('2026-12-01');
		await d.getByRole('button', { name: 'Start', exact: true }).click();
		await expect(d.getByRole('alert')).toHaveText('The end date must be on or after the start date.');
	});

	test('F05-E2 changing the start date keeps the other fields', async ({ page }) => {
		await gotoBacklog(page);
		await completeSprint1(page, 'Backlog');
		await region(page, 'APP Sprint 2').getByRole('button', { name: 'Start sprint' }).click();
		const d = page.getByRole('dialog', { name: 'Start sprint' });
		await d.getByLabel('Sprint name').fill('Billing sprint');
		await d.getByLabel(/^Duration/).selectOption({ label: '1 week' });
		await d.getByLabel('Start date').fill('2026-12-21');
		await page.waitForTimeout(300);
		await page.screenshot({ path: 'e2e/artifacts/BUG-04.png' });
		await expect(d.getByLabel('Start date')).toHaveValue('2026-12-21', { timeout: 2000 });
		await expect(d.getByLabel('End date')).toHaveValue('2026-12-27', { timeout: 1000 });
		await expect(d.getByLabel('Sprint name')).toHaveValue('Billing sprint', { timeout: 1000 });
	});

	test('F12-H1 multi-select and bulk move to a sprint', async ({ page }) => {
		await gotoBacklog(page);
		const bl = region(page, 'Backlog');
		await row(bl, 'APP-19').click({ modifiers: ['ControlOrMeta'] });
		await row(bl, 'APP-21').click({ modifiers: ['ControlOrMeta'] });
		const bar = page.getByRole('toolbar', { name: 'Bulk actions' });
		await expect(bar).toContainText('2 selected');
		await expect(page).not.toHaveURL(/item=/);
		await bar.getByRole('combobox', { name: 'Move to sprint' }).selectOption({ label: 'APP Sprint 2' });
		await expect(page.getByText('Move: 2 items updated')).toBeVisible();
		await expect(row(region(page, 'APP Sprint 2'), 'APP-19')).toBeVisible();
		await expect(row(region(page, 'APP Sprint 2'), 'APP-21')).toBeVisible();
		await expect(bar).toBeHidden();
	});

	test('F12-H2 shift-click range and bulk priority', async ({ page }) => {
		await gotoBacklog(page);
		const bl = region(page, 'Backlog');
		await row(bl, 'APP-20').click({ modifiers: ['ControlOrMeta'] });
		await row(bl, 'APP-22').click({ modifiers: ['Shift'] });
		const bar = page.getByRole('toolbar', { name: 'Bulk actions' });
		await expect(bar).toContainText('3 selected');
		await bar.getByRole('combobox', { name: 'Set priority' }).selectOption({ label: 'Highest' });
		await expect(page.getByText('Priority: 3 items updated')).toBeVisible();
		for (const k of ['APP-20', 'APP-21', 'APP-22']) expect((await mockItem(page, k)).priorityId).toBe('pr_highest');
		expect((await mockItem(page, 'APP-19')).priorityId).toBe('pr_high');
	});

	test('F12-E1 Escape clears the selection', async ({ page }) => {
		await gotoBacklog(page);
		await row(region(page, 'Backlog'), 'APP-19').click({ modifiers: ['ControlOrMeta'] });
		await expect(page.getByRole('toolbar', { name: 'Bulk actions' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('toolbar', { name: 'Bulk actions' })).toBeHidden();
	});
});
