// Configurable dashboards in the Reports tab (mock): create, add, configure, reorder, resize, remove, save, export.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { confirmDialog, expect, SPACE, test } from './fixtures';

async function gotoDashboards(page: Page) {
	await page.goto(`/s/${SPACE}/reports`);
	await expect(page.getByTestId('tile-scope')).toBeVisible({ timeout: 15_000 });
	await page.getByRole('navigation', { name: 'Report views' }).getByRole('link', { name: 'Dashboards' }).click();
	await expect(page).toHaveURL(/view=dashboards/);
	await expect(page.getByTestId('dashboards')).toBeVisible();
}
const widgets = (page: Page) => page.getByTestId('widget');

test('DB-1 a shared dashboard from the starter set: two-d table, edit, reorder, resize, filters, save, export', async ({ page }) => {
	await gotoDashboards(page);
	await expect(page.getByTestId('dashboards-empty')).toBeVisible();
	await page.getByRole('button', { name: 'New dashboard' }).click();
	await page.getByLabel('New dashboard name').fill('Team health');
	// Admins share with the space by default.
	await expect(page.getByLabel(/Everyone in/)).toBeChecked();
	await page.getByRole('button', { name: 'Create dashboard' }).click();
	await expect(page.getByTestId('dashboard-scope')).toContainText('Shared with everyone');
	await expect(widgets(page)).toHaveCount(6);
	// Assignee by status, with totals.
	const matrix = page.getByTestId('widget-matrix');
	await expect(matrix).toContainText('alex-dev');
	await expect(matrix).toContainText('Total');

	await page.getByRole('button', { name: 'Edit' }).click();
	// Move the burndown to the top, make the status chart full width, filter it to bugs, remove a tile.
	const burndownTitle = page.getByRole('heading', { name: /^Burndown:/ });
	await page.getByRole('button', { name: /^Move Burndown: .* up$/ }).click();
	await page.getByRole('button', { name: /^Move Burndown: .* up$/ }).click();
	await page.getByRole('button', { name: /^Move Burndown: .* up$/ }).click();
	await expect(widgets(page).first()).toHaveAttribute('data-kind', 'burndown');
	await expect(burndownTitle).toBeVisible();
	await page.getByLabel('Width of Status now').selectOption('3');
	await expect(page.getByTestId('widget').filter({ has: page.getByRole('heading', { name: 'Status now' }) })).toHaveClass(/md:col-span-3/);
	await page.getByRole('button', { name: 'Settings for Status now' }).click();
	const settings = page.getByTestId('widget-settings');
	await settings.getByLabel('Title').fill('Bugs by status');
	await settings.getByTestId(/filter-.*-type/).click();
	await page.getByRole('group', { name: /Work type/i }).getByLabel('Bug', { exact: true }).check();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('heading', { name: 'Bugs by status' })).toBeVisible();
	await page.getByRole('button', { name: 'Remove Average cycle time' }).click();
	await expect(widgets(page)).toHaveCount(5);
	// Add a filter results widget from a query.
	await page.getByRole('button', { name: 'Add widget' }).click();
	await page.getByRole('menuitem', { name: /Filter results/ }).click();
	await page.getByRole('button', { name: 'Settings for Filter results' }).click();
	await page.getByLabel('Widget query').fill('priority = Highest');
	await page.getByLabel('Widget query').press('Tab');
	await expect(page.getByTestId('widget-list').last()).toContainText('APP-');
	await page.getByRole('button', { name: 'Save dashboard' }).click();
	await expect(page.getByText('Dashboard saved')).toBeVisible();

	// Saved in the space config: still there after a reload.
	await page.reload();
	await expect(widgets(page)).toHaveCount(6);
	await expect(widgets(page).first()).toHaveAttribute('data-kind', 'burndown');
	await expect(page.getByRole('heading', { name: 'Bugs by status' })).toBeVisible();

	// Export: one ZIP with a CSV per widget, and one widget's CSV.
	await page.getByRole('button', { name: 'Export' }).click();
	const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'All widgets (ZIP of CSV files)' }).click()]);
	expect(zip.suggestedFilename()).toBe('APP-team-health-dashboard.zip');
	const bytes = await readFile((await zip.path())!);
	expect(bytes.subarray(0, 2).toString()).toBe('PK');
	expect(bytes.includes(Buffer.from('APP-team-health-01-burndown-'))).toBe(true);
	await page.getByRole('button', { name: 'Export' }).click();
	const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Assignee by status (CSV)' }).click()]);
	const text = (await readFile((await csv.path())!, 'utf8')).replace(/^﻿/, '');
	expect(text.split('\r\n')[0]).toMatch(/^Assignee,.*,Total$/);
	expect(text).toContain('Total,');
});

test('DB-2 a private dashboard: empty start, add a widget, then delete with the in-app confirm', async ({ page }) => {
	await gotoDashboards(page);
	await page.getByRole('button', { name: 'New dashboard' }).click();
	await page.getByLabel('New dashboard name').fill('My corner');
	await page.getByLabel('Only me').check();
	await page.getByLabel('An empty dashboard').check();
	await page.getByRole('button', { name: 'Create dashboard' }).click();
	// An empty dashboard opens in edit mode.
	await expect(page.getByRole('button', { name: 'Save dashboard' })).toBeVisible();
	await page.getByRole('button', { name: 'Add widget' }).click();
	await page.getByRole('menuitem', { name: /Two-dimensional table/ }).click();
	await page.getByRole('button', { name: 'Settings for Assignee by status' }).click();
	await page.getByLabel('Rows field').selectOption('priority');
	await page.getByLabel('Columns field').selectOption('type');
	await expect(page.getByRole('heading', { name: 'Priority by work type' })).toBeVisible();
	await page.getByRole('button', { name: 'Save dashboard' }).click();
	await expect(page.getByText('Dashboard saved')).toBeVisible();
	await expect(page.getByTestId('dashboard-scope')).toContainText('Only you');
	await page.reload();
	await expect(page.getByTestId('dashboard-select')).toHaveValue(/.+/);
	await expect(page.getByRole('heading', { name: 'Priority by work type' })).toBeVisible();

	await page.getByRole('button', { name: 'Edit' }).click();
	await page.getByRole('button', { name: 'Delete' }).click();
	const dlg = confirmDialog(page, 'Delete My corner?');
	await dlg.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('button', { name: 'Save dashboard' })).toBeVisible();
	await page.getByRole('button', { name: 'Delete' }).click();
	await confirmDialog(page, 'Delete My corner?').getByRole('button', { name: 'Delete dashboard' }).click();
	await expect(page.getByTestId('dashboards-empty')).toBeVisible();
});
