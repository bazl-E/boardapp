// Wave 5 batch E (filters and motion part): the x in the board search box (row 18), value counts in the Filter
// popover (row 20), new Advanced fields and operators (row 22), the error page (row 147) and enter motion that
// reduced motion turns off (rows 142, 143).
// Seed facts (app/src/lib/mock/seed.ts): the board shows sprint 1, APP-4 to APP-15; bugs APP-7 and APP-11;
// stories APP-4, 5, 8, 9; story points above 4: APP-4 (5), APP-8 (8), APP-9 (5).
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, cardKeys, openFilter, SPACE } from './fixtures';

const sorted = async (page: Page) => (await cardKeys(page)).sort();

test.describe('Board filters, wave 5', () => {
	test('NF-1 the x in the search box clears only the text', async ({ page }) => {
		await gotoBoard(page, '?type=Story');
		const box = page.getByRole('textbox', { name: 'Search this board' });
		await expect(page.getByRole('button', { name: 'Clear search text' })).toHaveCount(0);
		await box.fill('drag');
		await expect.poll(() => sorted(page)).toEqual(['APP-8']);
		await expect(page).toHaveURL(/q=drag/);
		await page.getByRole('button', { name: 'Clear search text' }).click();
		await expect(box).toHaveValue('');
		await expect(box).toBeFocused();
		await expect(page).not.toHaveURL(/q=drag/);
		await expect(page).toHaveURL(/type=Story/);
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-5', 'APP-8', 'APP-9']);
	});

	test('NF-2 each value shows how many items it matches', async ({ page }) => {
		await gotoBoard(page);
		const d = await openFilter(page);
		const count = (name: string) => d.locator('label', { has: page.getByRole('checkbox', { name, exact: true }) }).locator('[data-count]');
		await expect(count('Bug')).toHaveText('2');
		await expect(count('Story')).toHaveText('4');
		await expect(count('Epic')).toHaveText('0');
		// The count does not change the checkbox's accessible name, and checking a value filters to that many cards.
		await d.getByRole('checkbox', { name: 'Story', exact: true }).check();
		await expect.poll(async () => (await cardKeys(page)).length).toBe(4);
	});

	test('NF-3 Advanced: story points greater than, and summary contains', async ({ page }) => {
		await gotoBoard(page);
		const d = await openFilter(page);
		await d.getByRole('tab', { name: 'Advanced' }).click();
		const c1 = d.getByRole('group', { name: 'Condition 1' });
		await c1.getByLabel('Field').selectOption('points');
		await expect(c1.getByLabel('Operator').locator('option')).toHaveText(['is', 'is greater than', 'is less than', 'is empty', 'is not empty']);
		await c1.getByLabel('Operator').selectOption('gt');
		await c1.getByLabel('Value').fill('4');
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect(page).toHaveURL(/jq=storyPoints/);
		await expect.poll(() => sorted(page)).toEqual(['APP-4', 'APP-8', 'APP-9']);

		await d.getByRole('button', { name: 'Add condition' }).click();
		const c2 = d.getByRole('group', { name: 'Condition 2' });
		await c2.getByLabel('Field').selectOption('summary');
		await c2.getByLabel('Operator').selectOption('contains');
		await c2.getByLabel('Value').fill('backlog');
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect.poll(() => sorted(page)).toEqual(['APP-9']);
	});

	test('NF-4 Advanced: a custom field rule is kept in the URL', async ({ page }) => {
		await gotoBoard(page);
		const d = await openFilter(page);
		await d.getByRole('tab', { name: 'Advanced' }).click();
		const c1 = d.getByRole('group', { name: 'Condition 1' });
		await expect(c1.getByLabel('Field').locator('option', { hasText: 'Team' })).toHaveCount(1);
		await c1.getByLabel('Field').selectOption({ label: 'Team' });
		await c1.getByLabel('Operator').selectOption('notEmpty');
		await expect(c1.getByLabel('Value')).toHaveCount(0);
		await d.getByRole('button', { name: 'Apply' }).click();
		await expect(page).toHaveURL(/fr=/);
		// No seed item has a team yet.
		await expect.poll(() => sorted(page)).toEqual([]);
		await expect(page.getByRole('button', { name: 'Filter', exact: true })).toContainText('Filter (1)');
	});
});

test.describe('Error page', () => {
	// Loading an unknown address answers 404, which the browser logs as a failed resource: expected here, so only
	// that one message is taken off the console error list (every other error still fails the test).
	const allow404 = (errors: string[]) => {
		const i = errors.findIndex((e) => /status of 404/.test(e));
		if (i !== -1) errors.splice(i, 1);
	};

	test('NF-5 an unknown address shows 404 and ways back', async ({ page, errors }) => {
		await page.goto('/no-such-page');
		const main = page.getByTestId('error-page');
		await expect(main.getByText('404', { exact: true })).toBeVisible();
		await expect(main.getByRole('heading', { level: 1, name: 'This page does not exist' })).toBeVisible();
		await expect(main.getByRole('link', { name: 'Open space' })).toHaveCount(0);
		await main.getByRole('link', { name: 'All spaces' }).click();
		await expect(page).toHaveURL(/\/spaces$/);
		allow404(errors);
	});

	test('NF-6 an unknown page inside a space links back to that space', async ({ page, errors }) => {
		await page.goto(`/s/${SPACE}/not-a-tab`);
		const main = page.getByTestId('error-page');
		await expect(main.getByText('404', { exact: true })).toBeVisible();
		await expect(main.getByRole('link', { name: `Open space ${SPACE}` })).toHaveAttribute('href', `/s/${SPACE}`);
		await expect(main.getByRole('link', { name: 'For you' })).toBeVisible();
		allow404(errors);
	});
});

test.describe('Motion', () => {
	const anim = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).animationName);

	test('NF-7 menus rise and modals scale in, unless reduced motion is on', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Switch space' }).click();
		await expect(page.getByRole('menu')).toBeVisible();
		expect(await anim(page, '[role="menu"]')).toBe('ba-pop-in');
		await page.keyboard.press('Escape');

		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.getByRole('button', { name: 'Switch space' }).click();
		await expect(page.getByRole('menu')).toBeVisible();
		expect(await anim(page, '[role="menu"]')).toBe('none');
		await page.keyboard.press('Escape');

		await page.getByRole('button', { name: 'Filter', exact: true }).click();
		expect(await anim(page, '[role="dialog"][aria-label="Filter"]')).toBe('none');
		await page.keyboard.press('Escape');

		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
		const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
		await expect(dlg).toBeVisible();
		expect(await dlg.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
		await page.keyboard.press('Escape');

		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
		await expect(dlg).toBeVisible();
		expect(await dlg.evaluate((el) => getComputedStyle(el).animationName)).toBe('ba-modal-in');
	});

	test('NF-8 buttons fade colour in 150 ms and menu items in 50 ms', async ({ page }) => {
		await gotoBoard(page);
		const btn = page.getByRole('button', { name: 'Filter', exact: true });
		expect(await btn.evaluate((el) => getComputedStyle(el).transitionDuration)).toMatch(/^0\.15s/);
		await page.getByRole('button', { name: 'Switch space' }).click();
		const item = page.getByRole('menuitem', { name: 'All spaces' });
		expect(await item.evaluate((el) => getComputedStyle(el).transitionDuration)).toMatch(/^0\.05s/);
	});
});
