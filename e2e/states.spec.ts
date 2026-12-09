// Empty, missing and narrow-screen states, and the sign-in redirect.
import { test, expect, gotoBoard, column, seedWith, SPACE } from './fixtures';

test.describe('states', () => {
	test('ST-1 no spaces yet: the spaces list shows an empty state with a create button', async ({ page }) => {
		await seedWith(page, `m.spaces.clear();`);
		await page.goto('/spaces');
		await expect(page.getByRole('heading', { name: 'No spaces yet' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Create your first space' })).toHaveAttribute('href', '/spaces/new');
	});

	test('ST-2 empty space: board columns say "Drop work here", backlog says it is empty', async ({ page }) => {
		await seedWith(page, `m.spaces.get('sp_app').items = [];`);
		await page.goto(`/s/${SPACE}/board`);
		await expect(column(page, 'To Do')).toBeVisible();
		await expect(page.getByText('Drop work here')).toHaveCount(4);
		await page.goto(`/s/${SPACE}/backlog`);
		await expect(page.getByText('The backlog is empty. Create work to plan it.')).toBeVisible();
		await expect(page.getByRole('region', { name: 'APP Sprint 1' })).toContainText('(0 items)');
	});

	test('ST-3 scrum board with no active sprint links to the backlog', async ({ page }) => {
		await seedWith(page, `const s = m.spaces.get('sp_app'); s.sprints.forEach((x) => { if (x.state === 'active') x.state = 'closed'; }); m.syncSprintConfig && m.syncSprintConfig(s);`);
		await page.goto(`/s/${SPACE}/board`);
		await expect(page.getByRole('heading', { name: 'No sprint is running' })).toBeVisible();
		await page.getByRole('link', { name: 'Go to the backlog' }).click();
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/backlog`));
	});

	test('ST-4 item not found by URL (full page and panel)', async ({ page }) => {
		await page.goto(`/s/${SPACE}/item/999`);
		await expect(page.getByRole('heading', { level: 1, name: 'Work item not found' })).toBeVisible();
		await expect(page.getByText('APP-999 does not exist in this space')).toBeVisible();
		await page.getByRole('link', { name: 'Back to the backlog' }).click();
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/backlog`));
		await gotoBoard(page, '?item=999');
		await expect(page.getByRole('complementary', { name: 'Work item' }).getByRole('heading', { name: 'Work item not found' })).toBeVisible();
	});

	test('ST-5 unknown space key', async ({ page }) => {
		await page.goto('/s/NOPE/board');
		await expect(page.getByRole('heading', { level: 1, name: 'No space called NOPE' })).toBeVisible();
	});

	test('ST-6 phone width: sidebar is a drawer, board scrolls sideways, panel is full screen', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto(`/s/${SPACE}/board`);
		await expect(column(page, 'To Do')).toBeVisible();
		// The sidebar is a drawer; the space tabs stay and scroll sideways.
		await expect(page.getByRole('navigation', { name: 'Spaces' })).toBeHidden();
		await page.getByRole('button', { name: 'Open space menu' }).click();
		const drawer = page.getByRole('complementary', { name: 'Space menu' });
		await expect(drawer).toBeVisible();
		await page.keyboard.press('Escape');
		await drawer.getByRole('button', { name: 'Close menu' }).click();
		await expect(drawer).toBeHidden();
		const tabs = page.getByRole('navigation', { name: 'Space' });
		expect(await tabs.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto');
		await tabs.getByRole('link', { name: 'Backlog' }).click();
		await expect(page).toHaveURL(/backlog/);
		await page.goto(`/s/${SPACE}/board`);
		const scroller = column(page, 'To Do').locator('xpath=..');
		const { sw, cw, overflow } = await scroller.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, overflow: getComputedStyle(el).overflowX }));
		expect(overflow).toBe('auto');
		expect(sw).toBeGreaterThan(cw);
		await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
		await expect(column(page, 'Done')).toBeInViewport();
		// The panel covers the screen.
		await column(page, 'Done').getByRole('link').first().click();
		const panelBox = await page.getByRole('complementary', { name: /details$/ }).boundingBox();
		expect(panelBox!.width).toBeGreaterThanOrEqual(370);
	});

	test('ST-6b phone width: the page itself does not scroll sideways', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto(`/s/${SPACE}/board`);
		await expect(column(page, 'To Do')).toBeVisible();
		await page.screenshot({ path: 'e2e/artifacts/BUG-05.png' });
		const scrolledX = await page.evaluate(() => {
			window.scrollTo(400, 0);
			return window.scrollX;
		});
		expect(scrolledX).toBe(0);
	});

	test('ST-7 signed out: protected pages redirect to sign in', async ({ page }) => {
		await page.addInitScript(() => sessionStorage.setItem('boardapp-mock-signed-out', '1'));
		await page.goto(`/s/${SPACE}/board`);
		await expect(page).toHaveURL(/\/\?next=%2Fs%2FAPP%2Fboard/);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	});
});
