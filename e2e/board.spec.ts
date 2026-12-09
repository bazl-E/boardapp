// F06: the board. Columns from config, drag between and within columns, side panel, WIP limits.
import { test, expect, gotoBoard, column, card, cardKeys, panel, drag, mockItem } from './fixtures';

test.describe('F06 board', () => {
	test('F06-H1 columns render from the board config, active sprint only', async ({ page }) => {
		await gotoBoard(page);
		await expect(page.getByRole('heading', { level: 1, name: 'APP Sprint 1' })).toBeVisible();
		await expect(page.getByText('Goal: Sign-in and the first board')).toBeVisible();
		const names = await page.getByRole('region').locator('h2').allTextContents();
		expect(names.map((n) => n.split(',')[0]!.trim())).toEqual(['To Do', 'In Progress', 'Ready for Testing', 'Done']);
		// Seed: the active sprint holds APP-4 to APP-15, epics are not shown, other sprints are not shown.
		expect((await cardKeys(page)).sort()).toEqual(['APP-10', 'APP-11', 'APP-12', 'APP-13', 'APP-14', 'APP-15', 'APP-4', 'APP-5', 'APP-6', 'APP-7', 'APP-8', 'APP-9'].sort());
		expect((await cardKeys(column(page, 'To Do'))).sort()).toEqual(['APP-12', 'APP-14', 'APP-7', 'APP-9']);
		// "In Progress" holds two statuses (In Progress and In Review).
		expect((await cardKeys(column(page, 'In Progress'))).sort()).toEqual(['APP-15', 'APP-5', 'APP-6', 'APP-8']);
		await expect(card(page, 'APP-7')).toHaveAccessibleName(/flagged/);
	});

	test('F06-H2 drag a card to another column changes its status', async ({ page }) => {
		await gotoBoard(page);
		await drag(page, card(page, 'APP-7'), column(page, 'Done'));
		await expect(card(column(page, 'Done'), 'APP-7')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-7')).statusId).toBe('st_done');
		await card(page, 'APP-7').click();
		await expect(panel(page, 'APP-7').getByRole('button', { name: /^Status: Done/ })).toBeVisible();
		// Survives a reload (mock state is kept for the tab).
		await page.reload();
		await expect(card(column(page, 'Done'), 'APP-7')).toBeVisible();
	});

	test('F06-H3 drag within a column reorders (rank)', async ({ page }) => {
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		const before = await cardKeys(todo);
		expect(before).toEqual(['APP-7', 'APP-9', 'APP-12', 'APP-14']);
		await drag(page, card(todo, 'APP-14'), card(todo, 'APP-7'), 'top');
		await expect.poll(() => cardKeys(todo)).toEqual(['APP-14', 'APP-7', 'APP-9', 'APP-12']);
		await page.reload();
		await expect.poll(() => cardKeys(column(page, 'To Do'))).toEqual(['APP-14', 'APP-7', 'APP-9', 'APP-12']);
	});

	test('F06-H4 clicking a card opens the side panel, Escape closes it', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p).toBeVisible();
		await expect(page).toHaveURL(/[?&]item=7\b/);
		await expect(p.getByRole('heading', { level: 1 })).toHaveText('Redirect loop after the token expires');
		await expect(p.getByText('I can reproduce this on the staging build.')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(p).toBeHidden();
		await expect(page).not.toHaveURL(/item=/);
	});

	test('F06-E1 WIP header warns when a column goes over its max', async ({ page }) => {
		await gotoBoard(page);
		const rft = column(page, 'Ready for Testing');
		await expect(rft.getByText('max 2')).toBeVisible();
		await expect(rft).not.toHaveAccessibleName(/over the limit/);
		await drag(page, card(page, 'APP-9'), rft);
		await expect(card(rft, 'APP-9')).toBeVisible();
		await expect(rft).toHaveAccessibleName(/over the limit of 2/);
		await expect(rft.getByText('3 of max 2')).toBeVisible();
	});

	test('F06-E2 drop on one status zone of a two-status column sets that status', async ({ page }) => {
		await gotoBoard(page);
		const from = card(page, 'APP-9');
		const a = (await from.boundingBox())!;
		await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
		await page.mouse.down();
		await page.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 5, { steps: 3 });
		// While a card hovers "In Progress", it shows one drop zone per status (an overlay).
		const ip = (await column(page, 'In Progress').boundingBox())!;
		await page.mouse.move(ip.x + ip.width / 2, ip.y + ip.height / 2, { steps: 15 });
		const zone = column(page, 'In Progress').getByText('In Review', { exact: true });
		await expect(zone).toBeVisible();
		await page.waitForTimeout(300);
		const b = (await zone.boundingBox())!;
		await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 25 });
		for (let i = 0; i < 5; i++) {
			await page.waitForTimeout(100);
			await page.mouse.move(b.x + b.width / 2 + (i % 2), b.y + b.height / 2 + 1);
		}
		await page.mouse.up();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).statusId).toBe('st_review');
	});

	test('F06-N1 a failed move rolls back and shows an error', async ({ page }) => {
		await gotoBoard(page);
		await page.evaluate(() => ((window as unknown as { __mock: { failNext: string } }).__mock.failNext = 'POST /items/:iid/rank'));
		await drag(page, card(page, 'APP-7'), column(page, 'Done'));
		await expect(page.getByText(/GitHub did not accept the change/)).toBeVisible();
		await expect(card(column(page, 'To Do'), 'APP-7')).toBeVisible();
	});

	test('F06-H20 column headers total the story points of their cards and follow a move', async ({ page }) => {
		await gotoBoard(page);
		const pointsOf = async (keys: string[]) => {
			let n = 0;
			for (const k of keys) n += (await mockItem(page, k)).points ?? 0;
			return n;
		};
		const todo = column(page, 'To Do');
		const done = column(page, 'Done');
		const todoPts = await pointsOf(await cardKeys(todo));
		const donePts = await pointsOf(await cardKeys(done));
		const p7 = (await mockItem(page, 'APP-7')).points as number;
		expect(p7).toBeGreaterThan(0);
		await expect(todo.locator('[data-col-points]')).toHaveText(`${todoPts} pts`);
		await expect(todo).toHaveAccessibleName(new RegExp(`, ${todoPts} points`));
		await drag(page, card(page, 'APP-7'), done);
		await expect(card(done, 'APP-7')).toBeVisible();
		await expect(todo.locator('[data-col-points]')).toHaveText(`${todoPts - p7} pts`);
		await expect(done.locator('[data-col-points]')).toHaveText(`${donePts + p7} pts`);
	});
});
