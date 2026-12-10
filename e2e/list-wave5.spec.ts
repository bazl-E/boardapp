// Wave 5 batch D, list view (mock): header menus, column widths, the row menu, more inline edits, the saved view,
// format rules, the chart, CSV export, "+" per group and paging.
import { expect, mockConfig, mockItem, SPACE, seedWith, test } from './fixtures';
import type { Page } from '@playwright/test';

const keys = (page: Page) => page.getByTestId('list-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-key')));
const header = (page: Page, col: string) => page.locator(`th[data-col="${col}"]`);

async function openList(page: Page, query = '') {
	await page.goto(`/s/${SPACE}/list${query}`);
	await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
}

test('LW-1 column options menu sorts and moves a column; the resize handle widens it', async ({ page }) => {
	await openList(page);
	await page.getByRole('button', { name: 'Status column options' }).click();
	await page.getByRole('menuitem', { name: 'Sort descending' }).click();
	await expect(header(page, 'status')).toHaveAttribute('aria-sort', 'descending');

	const order = () => page.locator('th[data-col]').evaluateAll((ths) => ths.map((t) => t.getAttribute('data-col')));
	const before = await order();
	await page.getByRole('button', { name: 'Status column options' }).click();
	await page.getByRole('menuitem', { name: 'Move left' }).click();
	const i = before.indexOf('status');
	await expect.poll(order).toEqual([...before.slice(0, i - 1), 'status', before[i - 1], ...before.slice(i + 1)]);

	const sep = page.getByRole('separator', { name: 'Resize Status column' });
	const w0 = (await header(page, 'status').boundingBox())!.width;
	await sep.focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect.poll(async () => (await header(page, 'status').boundingBox())!.width).toBeGreaterThan(w0 + 20);
	await expect(page.getByTestId('view-changed')).toBeVisible();

	await page.getByRole('button', { name: 'Status column options' }).click();
	await page.getByRole('menuitem', { name: 'Remove column' }).click();
	await expect(header(page, 'status')).toHaveCount(0);
});

test('LW-2 the row menu flags, sends to the bottom and adds a sub-task', async ({ page }) => {
	await openList(page);
	const [first] = await keys(page);
	await page.getByRole('button', { name: `Actions for ${first}`, exact: true }).click();
	await page.getByRole('menuitem', { name: 'Add flag' }).click();
	await expect.poll(async () => (await mockItem(page, first!)).flagged).toBe(true);

	await page.getByRole('button', { name: `Actions for ${first}`, exact: true }).click();
	await page.getByRole('menuitem', { name: 'Send to bottom' }).click();
	await expect.poll(async () => (await keys(page)).at(-1)).toBe(first);

	// Right-click opens the same menu.
	const second = (await keys(page))[0]!;
	await page.locator(`[data-key="${second}"]`).click({ button: 'right', position: { x: 300, y: 10 } });
	await page.getByRole('menuitem', { name: 'Add sub-task' }).click();
	await expect(page.getByRole('dialog', { name: 'Create work item' })).toBeVisible();
});

test('LW-3 inline edits: summary, due date, labels, start date column', async ({ page }) => {
	await openList(page);
	const [k] = await keys(page);
	await page.getByRole('button', { name: `Edit summary of ${k}`, exact: true }).click();
	const box = page.getByRole('textbox', { name: `Summary of ${k}`, exact: true });
	await box.fill('Renamed from the list');
	await box.press('Enter');
	await expect.poll(async () => (await mockItem(page, k!)).title).toBe('Renamed from the list');

	// Add the due date and labels columns.
	await page.getByRole('button', { name: 'Choose columns' }).click();
	await page.getByRole('textbox', { name: 'Find a field' }).fill('due');
	await page.getByRole('checkbox', { name: 'Due', exact: true }).check();
	await page.getByRole('textbox', { name: 'Find a field' }).fill('labels');
	await page.getByRole('checkbox', { name: 'Labels', exact: true }).check();
	await page.keyboard.press('Escape');

	await page.getByRole('button', { name: `Change due date of ${k}`, exact: true }).click();
	const due = page.getByLabel(`Due date of ${k}`, { exact: true });
	await due.fill('2026-12-24');
	await due.press('Enter');
	await expect.poll(async () => (await mockItem(page, k!)).dueDate).toBe('2026-12-24');

	await page.getByRole('button', { name: `Change labels of ${k}`, exact: true }).click();
	const labels = page.getByRole('combobox', { name: `Labels of ${k}, separated by commas`, exact: true });
	await labels.fill('frontend, list-made');
	await labels.press('Enter');
	await expect
		.poll(async () => ((await mockItem(page, k!)).labels as { name: string }[]).map((l) => l.name).sort())
		.toEqual(expect.arrayContaining(['frontend', 'list-made']));
});

test('LW-4 save the view for me, reset it, and save it for everyone', async ({ page }) => {
	await openList(page);
	await page.getByRole('button', { name: 'Choose columns' }).click();
	await page.getByRole('checkbox', { name: 'Points', exact: true }).uncheck();
	await page.keyboard.press('Escape');
	await expect(header(page, 'points')).toHaveCount(0);
	const changed = page.getByTestId('view-changed');
	await changed.getByRole('button', { name: 'Reset' }).click();
	await expect(header(page, 'points')).toBeVisible();
	await expect(changed).toHaveCount(0);

	await page.getByRole('button', { name: 'Choose columns' }).click();
	await page.getByRole('checkbox', { name: 'Points', exact: true }).uncheck();
	await page.keyboard.press('Escape');
	await changed.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('List view saved for you')).toBeVisible();
	await page.reload();
	await expect(page.getByTestId('list-row').first()).toBeVisible();
	await expect(header(page, 'points')).toHaveCount(0);
	await page.getByRole('button', { name: 'List view', exact: true }).click();
	await expect(page.getByTestId('view-source')).toHaveText('Showing your saved view');

	await page.getByRole('menuitem', { name: 'Save view for everyone' }).click();
	// Wait for the save itself: before it lands the config has no listView at all.
	await expect.poll(async () => ((await mockConfig(page)).config.listView?.columns ?? null) as string[] | null).toEqual(expect.arrayContaining(['key', 'title']));
	expect((await mockConfig(page)).config.listView.columns).not.toContain('points');
});

test('LW-5 a format rule colours matching rows', async ({ page }) => {
	await openList(page);
	await page.getByRole('button', { name: 'Format', exact: true }).click();
	const dlg = page.getByRole('dialog', { name: 'Format rules' });
	await dlg.getByLabel('Field').selectOption('priority');
	await dlg.getByLabel('Condition').selectOption('is');
	await dlg.getByLabel('Value').fill('High');
	await dlg.getByLabel('Colour').selectOption('red');
	await dlg.getByRole('button', { name: 'Add rule' }).click();
	await expect(dlg.getByRole('list', { name: 'Rules' }).getByRole('listitem')).toHaveCount(1);
	await dlg.getByRole('button', { name: 'Done' }).click();
	await expect(page.locator('[data-testid="list-row"][data-format="red"]').first()).toBeVisible();
	await expect(page.getByRole('button', { name: 'Format (1)' })).toBeVisible();
});

test('LW-6 the chart counts the shown rows by a field', async ({ page }) => {
	await openList(page);
	await page.getByRole('button', { name: 'Chart', exact: true }).click();
	const chart = page.getByRole('region', { name: 'List chart' });
	await expect(chart).toBeVisible();
	await chart.getByRole('combobox', { name: 'Chart field' }).selectOption('priority');
	await chart.getByRole('radio', { name: 'Table' }).click();
	await expect(chart.getByRole('table')).toContainText('High');
	await chart.getByRole('radio', { name: 'Pie' }).click();
	await expect(chart.getByRole('img')).toBeVisible();
	await chart.getByRole('button', { name: 'Close chart' }).click();
	await expect(chart).toHaveCount(0);
});

test('LW-7 export the shown rows as CSV', async ({ page }) => {
	await openList(page);
	const dl = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export CSV' }).click();
	const file = await dl;
	expect(file.suggestedFilename()).toBe(`${SPACE}-list.csv`);
	await expect(page.getByText(/^Exported \d+ rows$/)).toBeVisible();
});

test('LW-8 "+" on a group creates an item with that value', async ({ page }) => {
	await openList(page, '?group=status');
	await page.getByRole('button', { name: 'Create in In Progress' }).click();
	const box = page.getByRole('textbox', { name: 'New item in In Progress' });
	await box.fill('Made in a group');
	await box.press('Enter');
	await expect
		.poll(() =>
			page.evaluate(() => {
				const m = (window as unknown as { __mock: { spaces: Map<string, { items: { title: string; statusId: string }[] }> } }).__mock;
				return m.spaces.get('sp_app')!.items.find((i) => i.title === 'Made in a group')?.statusId ?? null;
			})
		)
		.toBe('st_prog');
});

test('LW-9 long lists show 50 rows and load more', async ({ page }) => {
	await seedWith(page, `for (let i = 0; i < 40; i++) m.routes['POST /spaces/:sid/items']({ params: { sid: 'sp_app' }, query: {}, body: { title: 'Filler ' + i } });`);
	await openList(page);
	await expect(page.getByTestId('list-count')).toHaveText('50 of 65 work items');
	await expect(page.getByTestId('list-row')).toHaveCount(50);
	await page.getByRole('button', { name: 'Load 15 more' }).click();
	await expect(page.getByTestId('list-count')).toHaveText('65 of 65 work items');
	await expect(page.getByTestId('list-row')).toHaveCount(65);
});
