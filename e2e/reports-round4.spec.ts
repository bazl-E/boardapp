// Round 4 reports (mock): sprint burndown, working days (board settings) used by the burndown and the sprint headers.
import type { Page } from '@playwright/test';
import { expect, SPACE, test } from './fixtures';

async function gotoReports(page: Page) {
	await page.goto(`/s/${SPACE}/reports`);
	await expect(page.getByTestId('tile-scope')).toBeVisible({ timeout: 15_000 });
}

test('BD-1 the burndown shows the active sprint per day with an ideal line, a sprint picker and a unit switch', async ({ page }) => {
	await gotoReports(page);
	const card = page.getByTestId('report-burndown');
	await expect(card.getByTestId('burndown-chart')).toBeVisible();
	await expect(card.getByTestId('burndown-sprint')).toHaveValue('it_1');
	await expect(card.getByTestId('burndown-summary')).toContainText(/\d+ of \d+ (points|items) left/);
	// Every calendar day of the 14-day sprint while the space has no working days.
	await card.getByRole('button', { name: 'Show table' }).click();
	await expect(card.getByRole('table').locator('tbody tr')).toHaveCount(14);
	await expect(card.getByRole('table')).toContainText('2026-12-01');
	await card.getByRole('button', { name: 'Show chart' }).click();
	// Items instead of points.
	await card.getByTestId('burndown-unit').selectOption('count');
	await expect(card.getByTestId('burndown-summary')).toContainText(/items left/);
	// The closed sprint too.
	await card.getByTestId('burndown-sprint').selectOption('it_0');
	await expect(card).toContainText('APP Sprint 0');
	// Keyboard reads each day.
	await card.getByTestId('burndown-chart').focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByTestId('chart-tip')).toContainText('Ideal');
	// Burndown CSV in the export menu.
	await page.getByRole('button', { name: 'Export' }).click();
	const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Sprint burndown (CSV)' }).click()]);
	expect(csv.suggestedFilename()).toMatch(/^APP-sprint-burndown-.*\.csv$/);
});

test('BD-2 working days in board settings change the burndown and the sprint headers', async ({ page }) => {
	await page.goto(`/s/${SPACE}/settings/board`);
	const wd = page.getByTestId('working-days');
	await wd.getByTestId('wd-on').check();
	// Monday to Friday are on by default; add a holiday.
	await expect(wd.getByLabel('Sat')).not.toBeChecked();
	await expect(wd.getByLabel('Mon')).toBeChecked();
	await wd.getByTestId('wd-off').fill('2026-12-08');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Board settings saved')).toBeVisible();

	// 1 to 14 December 2026, weekdays only, without the 8th: 9 working days.
	await gotoReports(page);
	const card = page.getByTestId('report-burndown');
	await expect(card).toContainText('end of each working day');
	await card.getByRole('button', { name: 'Show table' }).click();
	await expect(card.getByRole('table').locator('tbody tr')).toHaveCount(9);
	await expect(card.getByRole('table')).not.toContainText('2026-12-05');
	await expect(card.getByRole('table')).not.toContainText('2026-12-08');

	await page.goto(`/s/${SPACE}/board`);
	await expect(page.getByTestId('sprint-days-left')).toHaveText(/working days? left|days? over/);
	await page.goto(`/s/${SPACE}/backlog`);
	await expect(page.getByTestId('sprint-days-left').first()).toHaveText(/working days? left|days? over/);

	// A bad date blocks saving.
	await page.goto(`/s/${SPACE}/settings/board`);
	await page.getByTestId('wd-off').fill('next friday');
	await expect(page.getByRole('alert').filter({ hasText: 'Non-working dates must look like' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});
