// Wave 5 batch F: the Summary tab (tiles, status donut, recent activity, breakdowns, epic progress).
// Seed facts: 25 items; epics APP-1 (children APP-4, 5, 6, 7, 25; two done), APP-2 and APP-3 (none done).
import { test, expect, SPACE } from './fixtures';

test.describe('W5F summary tab', () => {
	test('W5F-S1 Summary is the first tab, and the space still opens on the board', async ({ page }) => {
		await page.goto(`/s/${SPACE}`);
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/board`));
		const tabs = page.getByRole('navigation', { name: 'Space', exact: true }).getByRole('link');
		await expect(tabs.first()).toHaveText('Summary');
		await tabs.first().click();
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/summary`));
		await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeAttached();
	});

	test('W5F-S2 tiles, donut, activity, breakdowns and epic progress', async ({ page }) => {
		await page.goto(`/s/${SPACE}/summary`);
		for (const t of ['completed', 'updated', 'created', 'dueSoon']) await expect(page.getByTestId(`tile-${t}`)).toContainText(/\d+/);
		await expect(page.getByTestId('tile-updated')).toContainText('updated in the last 7 days');
		await expect(page.getByTestId('tile-dueSoon')).toContainText('due in the next 7 days or overdue');

		// Status overview: a donut with one segment per category, and the same numbers as a table.
		const status = page.getByTestId('report-summary-status');
		await expect(status.getByRole('img', { name: /^Work items per status category: 25 items;/ })).toBeVisible();
		for (const k of ['todo', 'inprogress', 'done']) await expect(status.locator(`[data-slice="${k}"]`)).toHaveCount(1);
		await status.getByRole('button', { name: 'Show table' }).click();
		await expect(status.getByRole('row', { name: /^To do \d+ \d+%$/ })).toBeVisible();

		// Recent activity comes from the report history.
		const activity = page.getByTestId('summary-activity');
		await expect(activity.getByRole('listitem').first()).toBeVisible();
		await expect(activity).toContainText(/moved (from .+ )?to /);
		await expect(activity.getByRole('link').first()).toHaveAttribute('href', new RegExp(`/s/${SPACE}/item/\\d+`));

		const prio = page.getByTestId('report-summary-priority');
		await prio.getByRole('button', { name: 'Show table' }).click();
		await expect(prio.getByRole('row', { name: /^Highest \d+$/ })).toBeVisible();

		await expect(page.getByTestId('summary-types').getByRole('row', { name: /^Bug \d+% \(4\)$/ })).toBeVisible();
		await expect(page.getByTestId('summary-workload').getByRole('row', { name: /^riya-k/ })).toBeVisible();
		await expect(page.getByTestId('summary-workload').getByRole('row', { name: /^Unassigned/ })).toBeVisible();

		const epics = page.getByTestId('summary-epics');
		await expect(epics.getByRole('progressbar', { name: 'APP-1 progress' })).toHaveAttribute('aria-valuetext', '2 of 5 done');
		await expect(epics.getByRole('progressbar', { name: 'APP-3 progress' })).toHaveAttribute('aria-valuetext', '0 of 2 done');
	});

	test('W5F-S3 a new item counts in the created tile; the page fits a phone', async ({ page }) => {
		await page.goto(`/s/${SPACE}/summary`);
		const created = page.getByTestId('tile-created');
		await expect(created).toContainText(/\d+/);
		const before = Number((await created.textContent())!.match(/\d+/)![0]);
		await page.getByRole('banner').getByRole('button', { name: 'Create' }).click();
		const d = page.getByRole('dialog', { name: 'Create work item' });
		await d.getByLabel('Summary (required)').fill('Counted on the summary');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();
		await expect(created).toContainText(String(before + 1));

		await page.setViewportSize({ width: 375, height: 800 });
		await expect(page.getByTestId('summary-epics')).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
	});
});
