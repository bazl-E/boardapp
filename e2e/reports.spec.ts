// Reports tab (mock): history loads with progress, filters change tiles and charts and live in the URL, exports download.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, SPACE, test } from './fixtures';

async function gotoReports(page: Page, query = '') {
	await page.goto(`/s/${SPACE}/reports${query}`);
	await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
	await expect(page.getByTestId('tile-scope')).toBeVisible({ timeout: 15_000 });
}
const tile = (page: Page, id: string) => page.getByTestId(`tile-${id}`);
const scopeIs = (page: Page, n: number) => expect(tile(page, 'scope')).toHaveText(new RegExp(`Items in scope\\s*${n}$`), { timeout: 15_000 });

async function pick(page: Page, chip: string, option: string) {
	await page.getByTestId(`filter-${chip}`).click();
	await page.getByRole('group', { name: new RegExp(chip, 'i') }).getByLabel(option, { exact: true }).check();
	await page.keyboard.press('Escape');
}

test('RP-1 the Reports tab loads history and shows tiles and every chart', async ({ page }) => {
	await page.goto(`/s/${SPACE}/board`);
	await page.getByRole('link', { name: 'Reports' }).first().click();
	await expect(page).toHaveURL(/\/reports$/);
	await scopeIs(page, 25);
	await expect(tile(page, 'completed')).toHaveText(/period\s*[1-9]\d*$/);
	await expect(tile(page, 'cycle')).toContainText(' d');
	for (const id of ['status', 'workload', 'created-resolved', 'flow', 'velocity', 'cycle', 'time-in-status']) {
		await expect(page.getByTestId(`report-${id}`).locator('svg[role="img"]')).toBeVisible();
	}
	// Velocity covers the closed and the active sprint.
	await expect(page.getByTestId('report-velocity-table')).toContainText('APP Sprint 0');
	await expect(page.getByTestId('report-velocity-table')).toContainText('APP Sprint 1');
	// The cumulative flow tooltip follows the keyboard.
	await page.getByTestId('report-flow').locator('svg[role="img"]').focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByTestId('chart-tip')).toContainText('Done');
});

test('RP-2 filter chips change the tiles and charts, live in the URL, and reset', async ({ page }) => {
	await gotoReports(page);
	await pick(page, 'assignee', 'Current user');
	await expect(page).toHaveURL(/assignee=%40me/);
	await scopeIs(page, 6);
	const workload = page.getByTestId('report-workload-table');
	await expect(workload).toContainText('alex-dev (you)');
	await expect(workload).not.toContainText('Unassigned');

	// "is not" flips the clause.
	await page.getByTestId('filter-assignee').click();
	await page.getByTestId('filter-assignee-not').click();
	await page.keyboard.press('Escape');
	await expect(page).toHaveURL(/not-assignee=%40me/);
	await scopeIs(page, 19);

	// Reload keeps the filters; Reset to default clears them.
	await page.reload();
	await scopeIs(page, 19);
	await page.getByTestId('reset-filters').click();
	await expect(page).toHaveURL(/\/reports$/);
	await scopeIs(page, 25);

	// Unassigned and a sprint together.
	await pick(page, 'assignee', 'Unassigned');
	await pick(page, 'sprint', 'APP Sprint 1');
	await scopeIs(page, 2);
	await expect(page.getByTestId('report-status-table')).toContainText('To Do');
});

test('RP-3 date range presets and a custom range', async ({ page }) => {
	await gotoReports(page);
	const created30 = Number((await tile(page, 'created').textContent())!.replace(/\D/g, ''));
	await page.getByTestId('range-select').selectOption('7d');
	await expect(page).toHaveURL(/range=7d/);
	await expect(page.getByTestId('report-created-resolved-table').locator('tbody tr')).toHaveCount(7);
	await page.getByTestId('range-select').selectOption('90d');
	await expect(page.getByTestId('report-flow-table').locator('tbody tr')).toHaveCount(90);
	const created90 = Number((await tile(page, 'created').textContent())!.replace(/\D/g, ''));
	expect(created90).toBeGreaterThanOrEqual(created30);
	await page.getByTestId('range-select').selectOption('custom');
	await page.getByTestId('range-from').fill('2026-11-01');
	await page.getByTestId('range-to').fill('2026-11-10');
	await expect(page).toHaveURL(/from=2026-11-01/);
	await expect(page).toHaveURL(/to=2026-11-10/);
	await expect(page.getByTestId('report-created-resolved-table').locator('tbody tr')).toHaveCount(10);
});

test('RP-4 export downloads CSVs and a ZIP named after the space and the range', async ({ page }) => {
	await gotoReports(page, '?assignee=%40me');
	await scopeIs(page, 6);
	const range = /APP-items-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv/;

	await page.getByRole('button', { name: 'Export' }).click();
	const [items] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Items in scope (CSV)' }).click()]);
	expect(items.suggestedFilename()).toMatch(range);
	const text = (await readFile((await items.path())!, 'utf8')).replace(/^﻿/, '');
	const lines = text.trim().split('\r\n');
	expect(lines).toHaveLength(7);
	expect(lines[0]).toContain('Key,Title,Type,Status,Assignees,Reporter,Priority,Sprint,Story points,Labels,Created,Started,Resolved,Cycle time (days),Days in To Do');
	expect(lines.slice(1).every((l) => l.includes('alex-dev'))).toBe(true);

	await page.getByRole('button', { name: 'Export' }).click();
	const [status] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Status counts (CSV)' }).click()]);
	expect(status.suggestedFilename()).toMatch(/^APP-status-counts-.*\.csv$/);
	expect((await readFile((await status.path())!, 'utf8')).split('\r\n')[0]).toContain('Status,Category,Items,Story points');

	await page.getByRole('button', { name: 'Export' }).click();
	const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'All files (ZIP)' }).click()]);
	expect(zip.suggestedFilename()).toMatch(/^APP-report-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.zip$/);
	const bytes = await readFile((await zip.path())!);
	expect(bytes.subarray(0, 2).toString()).toBe('PK');
	for (const n of ['items', 'status-counts', 'assignee-by-status', 'sprint-velocity', 'cumulative-flow']) expect(bytes.includes(Buffer.from(`APP-${n}-`))).toBe(true);
});

test('RP-5 each chart has a table view', async ({ page }) => {
	await gotoReports(page);
	const card = page.getByTestId('report-status');
	await card.getByRole('button', { name: 'Show table' }).click();
	await expect(card.getByRole('table')).toBeVisible();
	await expect(card.getByRole('table')).toContainText('In Progress');
	await card.getByRole('button', { name: 'Show chart' }).click();
	await expect(card.locator('svg[role="img"]')).toBeVisible();
});
