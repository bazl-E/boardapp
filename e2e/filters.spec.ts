// F11 (board part): text search, people, "Only my items", the Filter menu, clear, URL round trip.
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, gotoBacklog, cardKeys, row } from './fixtures';

const people = (page: Page) => page.getByRole('group', { name: 'Filter by assignee' });
const sorted = async (page: Page) => (await cardKeys(page)).sort();
const filterMenu = async (page: Page) => {
	await page.getByRole('button', { name: 'Filter', exact: true }).click();
	return page.getByRole('menu');
};

test.describe('F11 board filters', () => {
	test('F11-H1 text search narrows the cards', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('textbox', { name: 'Search this board' }).fill('redirect');
		await expect.poll(() => sorted(page)).toEqual(['APP-7']);
		await expect(page.getByText('Showing 1 of 12')).toBeVisible();
		await expect(page).toHaveURL(/redirect/i);
	});

	test('F11-H2 assignee avatars: single, multi, unassigned', async ({ page }) => {
		await gotoBoard(page);
		await people(page).getByRole('button', { name: 'Sam Ortiz' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-10', 'APP-7']);
		await expect(people(page).getByRole('button', { name: 'Sam Ortiz' })).toHaveAttribute('aria-pressed', 'true');
		await people(page).getByRole('button', { name: 'Riya Kapoor' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-10', 'APP-11', 'APP-13', 'APP-5', 'APP-7', 'APP-8', 'APP-9']);
		await people(page).getByRole('button', { name: 'Sam Ortiz' }).click();
		await people(page).getByRole('button', { name: 'Riya Kapoor' }).click();
		await people(page).getByRole('button', { name: 'Unassigned' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-12', 'APP-14']);
	});

	test('F11-H3 "Only my items" shows the signed-in user\'s cards', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Only my items' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-15', 'APP-4', 'APP-6', 'APP-8']);
	});

	test('F11-H4 filter menu: type, label, priority, status, flagged', async ({ page }) => {
		await gotoBoard(page);
		let menu = await filterMenu(page);
		await menu.getByRole('checkbox', { name: 'Bug' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-7']);
		await expect(page.getByRole('button', { name: 'Filter', exact: true })).toContainText('Filter (1)');
		await menu.getByRole('checkbox', { name: 'Bug' }).uncheck();

		await menu.getByRole('checkbox', { name: 'Highest' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-7']);
		await menu.getByRole('checkbox', { name: 'Highest' }).uncheck();

		await menu.getByRole('checkbox', { name: 'Ready for Testing' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-10', 'APP-11']);
		await menu.getByRole('checkbox', { name: 'Ready for Testing' }).uncheck();

		await menu.getByRole('checkbox', { name: 'ux' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-8']);
		await menu.getByRole('checkbox', { name: 'ux' }).uncheck();

		await menu.getByRole('checkbox', { name: 'Only flagged' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-7']);
		await page.keyboard.press('Escape');
		menu = page.getByRole('menu');
		await expect(menu).toBeHidden();
	});

	test('F11-H5 filter menu: by epic', async ({ page }) => {
		test.fail(true, 'BUG-01: the Epic section never shows because epics are filtered out before the facets are built');
		await gotoBoard(page);
		const menu = await filterMenu(page);
		await page.screenshot({ path: 'e2e/artifacts/BUG-01.png' });
		await menu.getByRole('checkbox', { name: /APP-1 Sign-in and accounts/ }).check({ timeout: 2000 });
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-5', 'APP-6', 'APP-7']);
	});

	test('F11-H6 filter menu: by sprint on the backlog', async ({ page }) => {
		await gotoBacklog(page);
		const menu = await filterMenu(page);
		await menu.getByRole('checkbox', { name: 'APP Sprint 2' }).check();
		await expect(row(page, 'APP-16')).toBeVisible();
		await expect(row(page, 'APP-7')).toBeHidden();
		await expect(row(page, 'APP-19')).toBeHidden();
	});

	test('F11-H7 custom filter button from the board config', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Bugs' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-7']);
	});

	test('F11-H8 clear all resets every filter', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Only my items' }).click();
		const menu = await filterMenu(page);
		await menu.getByRole('checkbox', { name: 'Story' }).check();
		await page.keyboard.press('Escape');
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-8']);
		await page.getByRole('button', { name: 'Clear filters' }).click();
		await expect.poll(async () => (await cardKeys(page)).length).toBe(12);
		await expect(page.getByRole('button', { name: 'Only my items' })).toHaveAttribute('aria-pressed', 'false');
		await expect(page.getByRole('button', { name: 'Clear filters' })).toBeHidden();
	});

	test('F11-H9 filters survive a reload through the URL', async ({ page }) => {
		await gotoBoard(page);
		await people(page).getByRole('button', { name: 'Riya Kapoor' }).click();
		const menu = await filterMenu(page);
		await menu.getByRole('checkbox', { name: 'Bug' }).check();
		await page.keyboard.press('Escape');
		await expect.poll(() => sorted(page)).toEqual(['APP-11']);
		const url = page.url();
		await page.reload();
		await expect.poll(() => sorted(page)).toEqual(['APP-11']);
		await expect(people(page).getByRole('button', { name: 'Riya Kapoor' })).toHaveAttribute('aria-pressed', 'true');
		// A link with the same query, opened in a new tab, shows the same filter.
		const other = await page.context().newPage();
		await other.goto(url);
		await expect.poll(() => sorted(other)).toEqual(['APP-11']);
		await other.close();
	});

	test('F11-E1 search with no match shows nothing and can be cleared', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('textbox', { name: 'Search this board' }).fill('zzz no such thing 🚀');
		await expect.poll(() => sorted(page)).toEqual([]);
		await page.getByRole('button', { name: 'Clear filters' }).click();
		await expect.poll(async () => (await cardKeys(page)).length).toBe(12);
		await expect(page.getByRole('textbox', { name: 'Search this board' })).toHaveValue('');
	});
});
