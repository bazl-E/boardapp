// Features added after the first suite: list view (S16), swimlanes, query language quick filters,
// saved filters (S18) and the notifications bell (S24), all on the mock.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBoard, cardKeys, card, mockItem, SPACE, quickFilter, openFilter, groupBy } from './fixtures';

/* list view */

async function gotoList(page: Page, query = '') {
	await page.goto(`/s/${SPACE}/list${query}`);
	await expect(page.getByRole('grid', { name: 'Work items' })).toBeVisible();
	await expect(listCell(page, 'APP-7')).toBeVisible();
}
const grid = (page: Page) => page.getByRole('grid', { name: 'Work items' });
/** The key link of a list row. */
const listCell = (page: Page, key: string) => grid(page).getByRole('link', { name: key, exact: true });
/** Keys of the list rows in display order. */
async function listKeys(page: Page): Promise<string[]> {
	const texts = await grid(page).getByRole('link').allInnerTexts();
	return texts.map((t) => t.trim()).filter((t) => /^APP-\d+$/.test(t));
}
const header = (page: Page, name: string) => grid(page).getByRole('columnheader', { name });

test.describe('S16 list view', () => {
	test('LV-H1 inline edit of priority and points saves to the item', async ({ page }) => {
		await gotoList(page);
		await page.getByRole('button', { name: 'Change priority of APP-9' }).click();
		await page.getByRole('combobox', { name: 'Priority of APP-9' }).selectOption({ label: 'Highest' });
		await expect(page.getByRole('combobox', { name: 'Priority of APP-9' })).toBeHidden();
		await expect(page.getByRole('button', { name: 'Change priority of APP-9' })).toContainText('Highest');
		await expect.poll(async () => (await mockItem(page, 'APP-9')).priorityId).toBe('pr_highest');

		await page.getByRole('button', { name: 'Change points for APP-22' }).click();
		const pts = page.getByRole('spinbutton', { name: 'Points for APP-22' });
		await pts.fill('13');
		await pts.press('Enter');
		await expect(page.getByRole('button', { name: 'Change points for APP-22' })).toHaveText('13');
		await expect.poll(async () => (await mockItem(page, 'APP-22')).points).toBe(13);

		// Survives a reload (the mock keeps its state for the tab).
		await page.reload();
		await expect(page.getByRole('button', { name: 'Change points for APP-22' })).toHaveText('13');
	});

	test('LV-E1 Escape in an inline editor keeps the old value', async ({ page }) => {
		await gotoList(page);
		await page.getByRole('button', { name: 'Change points for APP-22' }).click();
		const pts = page.getByRole('spinbutton', { name: 'Points for APP-22' });
		await pts.fill('40');
		await pts.press('Escape');
		await expect(pts).toBeHidden();
		await expect(page.getByRole('button', { name: 'Change points for APP-22' })).toHaveText('1');
		expect((await mockItem(page, 'APP-22')).points).toBe(1);
	});

	test('LV-H2 sort by a column: ascending, descending, then back to rank order', async ({ page }) => {
		await gotoList(page);
		const rank = await listKeys(page);
		expect(rank.length).toBe(25);
		const prio = header(page, 'Priority');
		await expect(prio).toHaveAttribute('aria-sort', 'none');

		await prio.getByRole('button', { name: 'Priority', exact: true }).click();
		await expect(page).toHaveURL(/[?&]sort=priority(&|$)/);
		await expect(prio).toHaveAttribute('aria-sort', 'ascending');
		// Highest first (APP-4 and APP-7, in rank order); the one item without a priority last.
		await expect.poll(async () => (await listKeys(page)).slice(0, 2).sort()).toEqual(['APP-4', 'APP-7']);
		expect((await listKeys(page)).at(-1)).toBe('APP-22');

		await prio.getByRole('button', { name: 'Priority', exact: true }).click();
		await expect(page).toHaveURL(/[?&]sort=-priority(&|$)/);
		await expect(prio).toHaveAttribute('aria-sort', 'descending');
		await expect.poll(async () => (await listKeys(page))[0]).toBe('APP-21'); // the only Lowest
		expect((await listKeys(page)).at(-1)).toBe('APP-22'); // empty values stay last

		await prio.getByRole('button', { name: 'Priority', exact: true }).click();
		await expect(page).not.toHaveURL(/sort=/);
		await expect.poll(() => listKeys(page)).toEqual(rank);
	});

	test('LV-H3 sort by summary is alphabetical and kept in the URL', async ({ page }) => {
		await gotoList(page, '?sort=title');
		await expect(header(page, 'Summary')).toHaveAttribute('aria-sort', 'ascending');
		const keys = await listKeys(page);
		const titles: string[] = [];
		for (const k of keys) titles.push((await mockItem(page, k)).title.toLowerCase());
		expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
	});
});

/* swimlanes */

const lane = (page: Page, name: string): Locator => page.getByRole('region', { name: new RegExp(name) });

test.describe('board swimlanes', () => {
	test('SL-H1 lanes by assignee: one lane per person, Unassigned last, collapsible', async ({ page }) => {
		await gotoBoard(page);
		await groupBy(page, 'Assignee');
		await expect(page).toHaveURL(/[?&]lanes=assignee/);

		const names = page.getByRole('heading', { level: 3 });
		await expect(names).toHaveCount(4);
		const heads = (await names.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
		expect(heads[0]).toMatch(/Alex Moreno 3 items$/);
		expect(heads[1]).toMatch(/Riya Kapoor 5 items$/);
		expect(heads[2]).toMatch(/Sam Ortiz 2 items$/);
		expect(heads[3]).toMatch(/Unassigned 2 items$/);

		// A card with two assignees sits in its first assignee's lane only.
		expect((await cardKeys(lane(page, 'Riya Kapoor'))).sort()).toEqual(['APP-11', 'APP-13', 'APP-5', 'APP-8', 'APP-9']);
		expect((await cardKeys(lane(page, 'Alex Moreno'))).sort()).toEqual(['APP-15', 'APP-4', 'APP-6']);
		expect((await cardKeys(lane(page, 'Unassigned'))).sort()).toEqual(['APP-12', 'APP-14']);
		// Each lane keeps the board's columns.
		await expect(page.getByRole('list', { name: 'Sam Ortiz, To Do' })).toContainText('APP-7');
		await expect(page.getByRole('list', { name: 'Sam Ortiz, Ready for Testing' })).toContainText('APP-10');

		// Collapse a lane, its cards go; the choice survives a reload.
		const toggle = lane(page, 'Riya Kapoor').getByRole('button', { expanded: true });
		await toggle.click();
		await expect(lane(page, 'Riya Kapoor').getByRole('button', { expanded: false })).toBeVisible();
		await expect(card(page, 'APP-9')).toBeHidden();
		await expect(card(page, 'APP-7')).toBeVisible();

		// Filters apply inside lanes.
		await page.getByRole('textbox', { name: 'Search this board' }).fill('redirect');
		await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1);
		await expect(page.getByRole('heading', { level: 3 })).toContainText('Sam Ortiz');

		// Back to no lanes.
		await page.getByRole('textbox', { name: 'Search this board' }).fill('');
		await groupBy(page, 'None');
		await expect(page).not.toHaveURL(/lanes=/);
		await expect(page.getByRole('heading', { level: 3 })).toHaveCount(0);
		await expect.poll(async () => (await cardKeys(page)).length).toBe(12);
	});
});

/* quick filters in the query language */

async function gotoSettings(page: Page) {
	await page.goto(`/s/${SPACE}/settings/board`);
	await expect(page.getByRole('heading', { level: 1, name: 'Board settings' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Column name' }).first()).toBeVisible();
}

test.describe('query language quick filters', () => {
	test('QL-H1 a quick filter with comparison operators and AND narrows the board', async ({ page }) => {
		await gotoSettings(page);
		await page.getByRole('button', { name: 'Add quick filter' }).click();
		await page.getByRole('textbox', { name: 'Filter name' }).last().fill('Big open work');
		await page.getByLabel('Filter query').last().fill('points >= 3 AND status != Done');
		await page.keyboard.press('Escape'); // close the autocomplete list
		await page.getByRole('textbox', { name: 'Filter description' }).last().fill('Three points or more, not done');
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();

		await gotoBoard(page);
		await (await quickFilter(page, 'Big open work')).click();
		// Board items with 3+ points: APP-4 (Done, so out), 5, 7, 8, 9, 12.
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-12', 'APP-5', 'APP-7', 'APP-8', 'APP-9']);
		// Combines with the built-in "Bugs" quick filter (AND).
		await (await quickFilter(page, 'Bugs')).click();
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-7']);
	});

	test('QL-E1 a query with a syntax error shows where and blocks saving', async ({ page }) => {
		await gotoSettings(page);
		await page.getByRole('button', { name: 'Add quick filter' }).click();
		await page.getByRole('textbox', { name: 'Filter name' }).last().fill('Broken');
		const q = page.getByLabel('Filter query').last();
		await q.fill('points >= AND');
		await expect(q).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByRole('alert').filter({ hasText: '^' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
	});
});

/* saved filters */

test.describe('S18 saved filters', () => {
	test('SF-H1 save the board filter, then open it from the sidebar', async ({ page }) => {
		await gotoBoard(page);
		await (await quickFilter(page, 'Assigned to me')).click();
		await (await openFilter(page)).getByRole('checkbox', { name: 'Story' }).check();
		await page.keyboard.press('Escape');
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-4', 'APP-8']);

		await page.getByRole('button', { name: 'Save filter' }).click();
		const d = page.getByRole('dialog', { name: 'Save filter' });
		await expect(d).toBeVisible();
		await d.getByRole('textbox', { name: 'Name' }).fill('My stories');
		await expect(d.getByRole('checkbox', { name: /Star it/ })).toBeChecked();
		await d.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(d).toBeHidden();
		await expect(page.getByText('Saved "My stories"')).toBeVisible();

		// Start from a clean board, then open the saved filter from the sidebar.
		await gotoBoard(page);
		await expect.poll(async () => (await cardKeys(page)).length).toBe(12);
		const link = page.getByRole('link', { name: 'My stories' });
		await expect(link).toBeVisible();
		await link.click();
		await expect(page).toHaveURL(/\/s\/APP\/board\?/);
		await expect.poll(async () => (await cardKeys(page)).sort()).toEqual(['APP-4', 'APP-8']);
		await expect(await quickFilter(page, 'Assigned to me')).toBeChecked();

		// It is listed on the filters page too.
		await page.goto('/filters');
		await expect(page.getByText('My stories')).toBeVisible();
	});

	test('SF-E1 a filter needs a name', async ({ page }) => {
		await gotoBoard(page);
		await (await quickFilter(page, 'Assigned to me')).click();
		await page.getByRole('button', { name: 'Save filter' }).click();
		const d = page.getByRole('dialog', { name: 'Save filter' });
		await d.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(d.getByText('Give the filter a name.')).toBeVisible();
		await expect(d).toBeVisible();
	});
});

/* notifications */

test.describe('S24 notifications bell', () => {
	test('NB-H1 unread count, open one item, mark all as read', async ({ page }) => {
		await gotoBoard(page);
		const bell = page.getByRole('button', { name: 'Notifications, 3 unread' });
		await expect(bell).toBeVisible();
		await bell.click();
		const menu = page.getByRole('menu');
		await expect(menu.getByRole('menuitem')).toHaveCount(4);
		await expect(menu.getByRole('menuitem').first()).toContainText('sam-ortiz mentioned you in a comment on APP-7');
		await expect(menu.getByLabel('Unread')).toHaveCount(3);

		// Opening one marks it read and goes to the item.
		await menu.getByRole('menuitem').filter({ hasText: 'assigned you APP-4' }).click();
		await expect(page).toHaveURL(/\/s\/APP\/item\/4$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Sign in with GitHub' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Notifications, 2 unread' })).toBeVisible();

		await page.getByRole('button', { name: 'Notifications, 2 unread' }).click();
		await page.getByRole('menu').getByRole('button', { name: 'Mark all as read' }).click();
		await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
		await expect(page.getByRole('menu').getByLabel('Unread')).toHaveCount(0);

		// The server agrees after a reload. The page marks them read at once and tells the server right after:
		// wait for the server's end state first, or a reload can cut the request off.
		await expect
			.poll(() =>
				page.evaluate(() => {
					const m = (window as unknown as { __mock: { routes: Record<string, (i: unknown) => { unread: number }> } }).__mock;
					return m.routes['GET /notifications']!({ params: {}, query: {}, body: {} }).unread;
				})
			)
			.toBe(0);
		await page.reload();
		await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
	});
});
