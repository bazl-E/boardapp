// Board wave 2: the Filter popover (Basic, Advanced, Query), the Custom filters dropdown, the Group button and
// the space tabs. Seed facts as in filters.spec.ts (APP-7 and APP-11 are the board's bugs).
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, gotoBacklog, cardKeys, openFilter, quickFilter, groupBy } from './fixtures';

const sorted = async (page: Page) => (await cardKeys(page)).sort();

test.describe('toolbar and navigation', () => {
	test('TB-1 Filter popover Basic: pick a field, search its values, Clear all', async ({ page }) => {
		await gotoBoard(page);
		const d = await openFilter(page);
		await expect(d.getByRole('tab', { name: 'Basic' })).toHaveAttribute('aria-selected', 'true');
		const fields = d.getByRole('list', { name: 'Filter fields' });
		for (const f of ['Space', 'Parent', 'Assignee', 'Status', 'Work type', 'Labels']) await expect(fields.getByRole('button', { name: f, exact: true })).toBeVisible();
		await fields.getByRole('button', { name: 'Work type', exact: true }).click();
		await d.getByRole('textbox', { name: 'Search Work type values' }).fill('bu');
		await expect(d.getByRole('checkbox', { name: 'Story' })).toHaveCount(0);
		await d.getByRole('checkbox', { name: 'Bug' }).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-7']);
		await d.getByRole('button', { name: 'Clear all' }).click();
		await expect.poll(async () => (await cardKeys(page)).length).toBe(12);
	});

	test('TB-2 Basic: add, pin and remove fields; the layout is remembered', async ({ page }) => {
		await gotoBoard(page);
		let d = await openFilter(page);
		await d.getByRole('button', { name: 'Add field' }).click();
		await d.getByRole('menuitem', { name: 'Priority' }).click();
		const fields = d.getByRole('list', { name: 'Filter fields' });
		await expect(fields.getByRole('button', { name: 'Priority', exact: true })).toBeVisible();
		await d.getByRole('button', { name: 'Pin Priority' }).click();
		await expect(d.getByRole('button', { name: 'Unpin Priority' })).toBeVisible();
		await d.getByRole('button', { name: 'Labels field actions' }).click();
		await d.getByRole('menuitem', { name: 'Remove field' }).click();
		await expect(fields.getByRole('button', { name: 'Labels', exact: true })).toHaveCount(0);
		await page.reload();
		d = await openFilter(page);
		const names = await d.locator('[data-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-field')));
		expect(names[0]).toBe('priority');
		expect(names).not.toContain('labels');
	});

	test('TB-3 Advanced: AND rows set facets, OR across fields becomes a query', async ({ page }) => {
		await gotoBoard(page);
		const d = await openFilter(page);
		await d.getByRole('tab', { name: 'Advanced' }).click();
		const c1 = d.getByRole('group', { name: 'Condition 1' });
		await c1.getByLabel('Field').selectOption('type');
		await c1.getByLabel('Value').selectOption('Bug');
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-7']);
		await expect(page).toHaveURL(/type=Bug/);

		await d.getByRole('button', { name: 'Add condition' }).click();
		const c2 = d.getByRole('group', { name: 'Condition 2' });
		await c2.getByLabel('Field').selectOption('assignee');
		await c2.getByLabel('Value').selectOption('me');
		await d.getByLabel('Join conditions with').selectOption('or');
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect(page).toHaveURL(/jq=/);
		// Bugs (APP-7, APP-11) or mine (APP-4, 6, 8, 15).
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-15', 'APP-4', 'APP-6', 'APP-7', 'APP-8']);
	});

	test('TB-4 Query tab starts from the Basic choices and applies query text', async ({ page }) => {
		await gotoBoard(page, '?type=Bug');
		const d = await openFilter(page);
		await d.getByRole('tab', { name: 'Query' }).click();
		const q = d.getByLabel('Filter query');
		await expect(q).toHaveValue('type = "Bug"');
		await q.fill('priority = Highest');
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-7']);
		await expect(page).not.toHaveURL(/type=Bug/);
	});

	test('TB-5 Custom filters dropdown: built-ins and board filters, several at once, manage link', async ({ page }) => {
		await gotoBoard(page);
		await (await quickFilter(page, 'Bugs')).check();
		await expect.poll(() => sorted(page)).toEqual(['APP-11', 'APP-7']);
		await (await quickFilter(page, 'Assigned to me')).check();
		await expect.poll(() => sorted(page)).toEqual([]);
		await expect(page.getByRole('button', { name: /^Custom filters/ })).toContainText('(2)');
		const d = page.getByRole('dialog', { name: 'Custom filters' });
		await d.getByRole('textbox', { name: 'Search custom filters' }).fill('recent');
		await expect(d.getByRole('checkbox')).toHaveCount(1);
		await expect(d.getByRole('link', { name: 'Manage custom filters' })).toHaveAttribute('href', /settings\/board/);
	});

	test('TB-6 Group: none, assignee, parent, stories', async ({ page }) => {
		await gotoBoard(page);
		await groupBy(page, 'Parent (epic)');
		await expect(page).toHaveURL(/lanes=epic/);
		await expect(page.getByRole('button', { name: /^Group/ })).toContainText('Parent (epic)');
		await groupBy(page, 'Sub-tasks under their parent');
		await expect(page).toHaveURL(/lanes=story/);
		await groupBy(page, 'None');
		await expect(page).not.toHaveURL(/lanes=/);
	});

	test('TB-7 space tabs: Backlog, Active sprint, List, Releases, Components, settings; share and actions', async ({ page }) => {
		await gotoBacklog(page);
		const tabs = page.getByRole('navigation', { name: 'Space' });
		for (const t of ['Backlog', 'Active sprint', 'List', 'Releases', 'Components', 'Space settings']) await expect(tabs.getByRole('link', { name: t, exact: true })).toBeVisible();
		await expect(tabs.getByRole('link', { name: 'Backlog' })).toHaveAttribute('aria-current', 'page');
		await tabs.getByRole('link', { name: 'List', exact: true }).click();
		await expect(page).toHaveURL(/\/list/);
		await expect(tabs.getByRole('link', { name: 'List', exact: true })).toHaveAttribute('aria-current', 'page');
		await page.getByRole('button', { name: 'Space actions' }).click();
		await expect(page.getByRole('menuitem', { name: 'Space settings' })).toBeVisible();
		await page.keyboard.press('Escape');
		await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.getByRole('button', { name: 'Copy board link' }).click();
		await expect(page.getByText(/Board link copied|Copy this link/)).toBeVisible();
		// The sidebar lists spaces, not views.
		await expect(page.getByRole('navigation', { name: 'Spaces' })).toBeVisible();
	});
});
