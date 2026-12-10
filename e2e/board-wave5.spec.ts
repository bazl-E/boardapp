// Wave 5, batch A (board): card hover actions and inline edit, card menu, composer pickers, insert between cards,
// column header menu, add a status column, more lane modes with Recents, "-" for all lanes, view options with
// save and reset, full screen, stand-up mode, insights, minimap, card covers, sub-tasks, parent tag and done tick.
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, column, card, cardKeys, mockItem, mockConfig, seedWith, confirmDialog, SPACE } from './fixtures';

async function cardMenu(page: Page, key: string) {
	await card(page, key).hover();
	await page.getByRole('button', { name: `Actions for ${key}` }).click();
	return page.getByRole('menu', { name: `${key} actions` });
}

test.describe('board wave 5', () => {
	test('W5-1 hover actions: the pencil edits the summary in place (Enter saves, Escape cancels)', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-9').hover();
		await page.getByRole('button', { name: 'Edit summary of APP-9' }).click();
		const box = page.getByRole('textbox', { name: 'Summary of APP-9' });
		await expect(box).toHaveValue('Rank items in the backlog');
		await box.fill('Rank items by drag and drop');
		await box.press('Enter');
		await expect(card(page, 'APP-9')).toHaveAccessibleName(/Rank items by drag and drop/);
		await expect.poll(async () => (await mockItem(page, 'APP-9')).title).toBe('Rank items by drag and drop');

		// Escape keeps the old summary; the Cancel button too.
		await card(page, 'APP-9').hover();
		await page.getByRole('button', { name: 'Edit summary of APP-9' }).click();
		await page.getByRole('textbox', { name: 'Summary of APP-9' }).fill('Nope');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('textbox', { name: 'Summary of APP-9' })).toHaveCount(0);
		await expect(card(page, 'APP-9')).toHaveAccessibleName(/Rank items by drag and drop/);
	});

	test('W5-2 card menu: copy key, flag, remove from sprint, archive and delete', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await gotoBoard(page);
		let menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Copy key' }).click();
		await expect(page.getByText('APP-9 copied')).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('APP-9');

		menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Add flag' }).click();
		await expect(card(page, 'APP-9')).toHaveAccessibleName(/flagged/);
		await expect.poll(async () => (await mockItem(page, 'APP-9')).labels.map((l: { name: string }) => l.name)).toContain('flagged');

		menu = await cardMenu(page, 'APP-11');
		await menu.getByRole('menuitem', { name: 'Remove from sprint' }).click();
		await expect(card(page, 'APP-11')).toHaveCount(0);
		await expect.poll(async () => (await mockItem(page, 'APP-11')).sprintId).toBeNull();

		menu = await cardMenu(page, 'APP-10');
		await menu.getByRole('menuitem', { name: 'Archive' }).click();
		await expect(card(page, 'APP-10')).toHaveCount(0);
		await expect(page.getByText('APP-10 archived')).toBeVisible();
		expect((await mockItem(page, 'APP-10')).archived).toBe(true);

		// Right-click opens the same menu.
		await card(page, 'APP-14').click({ button: 'right' });
		await page.getByRole('menu', { name: 'APP-14 actions' }).getByRole('menuitem', { name: 'Delete' }).click();
		await confirmDialog(page, 'Delete APP-14?').getByRole('button', { name: 'Delete' }).click();
		await expect(card(page, 'APP-14')).toHaveCount(0);
		await expect.poll(async () => await mockItem(page, 'APP-14')).toBeNull();
	});

	test('W5-3 the column composer has work type, assignee and due date and stays open after Enter', async ({ page }) => {
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		await todo.getByRole('button', { name: 'Create' }).click();
		const form = todo.getByRole('form', { name: 'New item in To Do' });
		await form.getByRole('combobox', { name: 'Work type' }).selectOption('Bug');
		await form.getByRole('combobox', { name: 'Assignee' }).selectOption('riya-k');
		await form.getByLabel('Due date').fill('2026-12-24');
		await form.getByRole('textbox', { name: 'New item in To Do' }).fill('Login button misaligned');
		await page.keyboard.press('Enter');
		await expect(card(todo, 'APP-26')).toBeVisible();
		const it = await mockItem(page, 'APP-26');
		expect(it.type).toBe('Bug');
		expect(it.assignees.map((a: { login: string }) => a.login)).toEqual(['riya-k']);
		expect(it.dueDate).toBe('2026-12-24');
		expect(it.sprintId).toBe('it_1');
		// Still open and empty for the next one.
		await expect(form.getByRole('textbox', { name: 'New item in To Do' })).toHaveValue('');
		await expect(form.getByRole('textbox', { name: 'New item in To Do' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(form).toHaveCount(0);
	});

	test('W5-4 insert a new card between two cards', async ({ page }) => {
		await gotoBoard(page);
		const todo = column(page, 'To Do');
		const before = await cardKeys(todo);
		expect(before.slice(0, 2)).toEqual(['APP-7', 'APP-9']);
		await card(todo, 'APP-9').hover();
		await todo.getByRole('button', { name: 'Add an item between APP-7 and APP-9' }).click();
		await page.getByRole('textbox', { name: 'New item in To Do after APP-7' }).fill('Squeezed in');
		await page.keyboard.press('Enter');
		await expect(card(todo, 'APP-26')).toBeVisible();
		await expect.poll(() => cardKeys(todo).then((k) => k.slice(0, 3))).toEqual(['APP-7', 'APP-26', 'APP-9']);
		// The rank on the server agrees: right after APP-7 in the Project order.
		const [a7, a26, a9] = await Promise.all([mockItem(page, 'APP-7'), mockItem(page, 'APP-26'), mockItem(page, 'APP-9')]);
		expect(a7.position).toBeLessThan(a26.position);
		expect(a26.position).toBeLessThan(a9.position);
	});

	test('W5-5 column header menu: set limit, move, rename in place (admins)', async ({ page }) => {
		await gotoBoard(page);
		await column(page, 'In Progress').hover();
		await page.getByRole('button', { name: 'In Progress column actions' }).click();
		await page.getByRole('menuitem', { name: 'Set limit…' }).click();
		const d = page.getByRole('dialog', { name: 'Limits for In Progress' });
		await d.getByLabel('Maximum').fill('6');
		await d.getByRole('button', { name: 'Save limits' }).click();
		await expect(page.getByText('Limits of In Progress saved')).toBeVisible();
		await expect.poll(async () => (await mockConfig(page)).config.boards[0].columns[1].max).toBe(6);

		await page.getByRole('button', { name: 'In Progress column actions' }).click();
		await page.getByRole('menuitem', { name: 'Move right' }).click();
		await expect.poll(async () => (await mockConfig(page)).config.boards[0].columns.map((c: { name: string }) => c.name)).toEqual(['To Do', 'Ready for Testing', 'In Progress', 'Done']);
		// The board re-renders a moment after the config is saved: wait for the headings' end state.
		await expect
			.poll(async () => (await page.getByRole('region').locator('h2').allTextContents()).map((n) => n.split(',')[0]!.trim()))
			.toEqual(['To Do', 'Ready for Testing', 'In Progress', 'Done']);

		await column(page, 'Ready for Testing').getByRole('heading', { level: 2 }).dblclick();
		const input = page.getByRole('textbox', { name: 'New name for Ready for Testing' });
		await input.fill('QA');
		await input.press('Enter');
		await expect(column(page, 'QA')).toBeVisible();
		expect((await mockConfig(page)).config.boards[0].columns[1].name).toBe('QA');
	});

	test('W5-6 add a status column from the board', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Add a status column' }).click();
		const d = page.getByRole('dialog', { name: 'Add a status column' });
		await d.getByLabel('Name').fill('Ready to ship');
		await d.getByLabel('Category').selectOption('done');
		await d.getByRole('button', { name: 'Add column' }).click();
		await expect(column(page, 'Ready to ship')).toBeVisible();
		const cfg = await mockConfig(page);
		const st = cfg.statuses.find((s: { name: string }) => s.name === 'Ready to ship');
		expect(st.category).toBe('done');
		expect(cfg.config.boards[0].columns.at(-1)).toEqual({ name: 'Ready to ship', statuses: [st.id], min: null, max: null });
	});

	test('W5-7 lanes by priority, work type and label, with Recents; "-" collapses and expands all lanes', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Group' }).click();
		await page.getByRole('menuitemradio', { name: 'Priority' }).click();
		await expect(page).toHaveURL(/lanes=priority/);
		const lanes = page.locator('section h3 button');
		await expect(lanes.first()).toContainText('Highest');
		await expect(page.getByRole('button', { name: /^High \d+ items?/ })).toBeVisible();

		await page.getByRole('button', { name: 'Group' }).click();
		await page.getByRole('menuitemradio', { name: 'Work type' }).click();
		await expect(page.getByRole('button', { name: /Bug \d+ items?/ })).toBeVisible();
		await page.getByRole('button', { name: 'Group' }).click();
		const recent = page.getByRole('group', { name: 'Recent' });
		await expect(recent.getByRole('menuitem')).toHaveText(['Work type', 'Priority']);
		await recent.getByRole('menuitem', { name: 'Priority' }).click();
		await expect(page).toHaveURL(/lanes=priority/);

		// "-" collapses every lane, again expands them.
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('-');
		await expect(page.locator('section h3 button[aria-expanded="true"]')).toHaveCount(0);
		await page.keyboard.press('-');
		await expect(page.locator('section h3 button[aria-expanded="false"]')).toHaveCount(0);

		await page.getByRole('button', { name: 'Group' }).click();
		await page.getByRole('menuitem', { name: 'Clear grouping' }).click();
		await expect(page).not.toHaveURL(/lanes=/);
	});

	test('W5-8 view options and the shared saved view: Save and Reset only while the view differs', async ({ page }) => {
		await gotoBoard(page);
		await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
		await page.getByRole('button', { name: 'View settings' }).click();
		await page.getByLabel('Fill the board width').check();
		await page.getByLabel('The whole board scrolls').check();
		await page.getByLabel('Labels').uncheck();
		await expect(page.locator('#board-columns')).toHaveAttribute('data-column-size', 'flex');
		await expect(page.locator('#board-columns')).toHaveAttribute('data-scroll', 'board');
		await expect(card(page, 'APP-9').locator('..').getByText('frontend')).toHaveCount(0);

		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Save view' }).click();
		await expect(page.getByText('View saved for everyone')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
		expect((await mockConfig(page)).config.boards[0].view).toEqual({ columnSize: 'flex', scroll: 'board', hide: ['labels'] });

		// A filter makes the view differ; Reset brings back the saved one.
		await page.goto(`/s/${SPACE}/board?type=Bug`);
		await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible();
		await page.getByRole('button', { name: 'Reset' }).click();
		await expect(page).not.toHaveURL(/type=Bug/);
		await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);
		await expect(page.locator('#board-columns')).toHaveAttribute('data-column-size', 'flex');
	});

	test('W5-9 a saved view applies its filters when the board opens; readers cannot save it', async ({ page }) => {
		await seedWith(page, `const s = m.spaces.get('sp_app'); s.config.boards[0].view = { filter: 'type=Bug', collapsed: ['Done'] }; s.permission = 'write';`);
		await gotoBoard(page);
		await expect(page).toHaveURL(/type=Bug/);
		await expect(page.getByRole('region', { name: /^Done, collapsed/ })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Expand Done' }).click();
		await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
		// No admin-only column tools for writers.
		await expect(page.getByRole('button', { name: 'To Do column actions' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Add a status column' })).toHaveCount(0);
	});

	test('W5-10 full screen hides the app chrome; Escape returns', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Full screen' }).click();
		const root = page.getByTestId('board-root');
		await expect(root).toHaveAttribute('data-full', 'true');
		const box = (await root.boundingBox())!;
		expect(box.x).toBe(0);
		expect(box.y).toBe(0);
		await page.keyboard.press('Escape');
		await expect(root).not.toHaveAttribute('data-full', 'true');
	});

	test('W5-11 stand-up mode: turned on in Details, steps through people and filters the board', async ({ page }) => {
		await gotoBoard(page);
		await expect(page.getByRole('button', { name: 'Stand-up' })).toHaveCount(0);
		await page.goto(`/s/${SPACE}/settings/details`);
		await page.getByRole('checkbox', { name: /Stand-ups/ }).check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Space details saved')).toBeVisible();
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Stand-up' }).click();
		const panel = page.getByRole('region', { name: 'Stand-up' });
		await expect(panel.getByTestId('standup-current')).toContainText('Alex Moreno');
		await expect(page.getByTestId('board-root')).toHaveAttribute('data-full', 'true');
		await expect(card(page, 'APP-6')).toBeVisible(); // alex-dev
		await expect(card(page, 'APP-9')).toHaveCount(0); // riya-k
		await panel.getByRole('button', { name: 'Next person' }).click();
		await expect(panel.getByTestId('standup-current')).toContainText('Riya Kapoor');
		await expect(card(page, 'APP-9')).toBeVisible();
		await expect(card(page, 'APP-6')).toHaveCount(0);
		await panel.getByRole('combobox', { name: 'Minutes per person' }).selectOption('2');
		await expect(panel.getByRole('timer')).toHaveText(/^[12]:\d\d$/);
		await panel.getByRole('button', { name: 'End stand-up' }).click();
		await expect(panel).toHaveCount(0);
		await expect(card(page, 'APP-6')).toBeVisible();
		await expect(page.getByTestId('board-root')).not.toHaveAttribute('data-full', 'true');
	});

	test('W5-12 insights panel and the minimap when columns overflow', async ({ page }) => {
		await page.setViewportSize({ width: 900, height: 800 });
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Insights' }).click();
		const ins = page.getByRole('complementary', { name: 'Insights' });
		await expect(ins.getByTestId('insights-progress')).toContainText(/\d+ done, \d+ in progress, \d+ to do \(points\)/);
		await expect(ins.getByRole('list', { name: 'Open work by person' })).toContainText('Riya Kapoor');
		await ins.getByRole('button', { name: 'Close insights' }).click();
		await expect(ins).toHaveCount(0);

		const map = page.getByTestId('board-minimap');
		await expect(map).toBeVisible();
		await map.focus();
		await page.keyboard.press('End');
		await expect.poll(() => page.locator('#board-columns').evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
	});

	test('W5-13 card cover: pick a colour from our palette, then remove it', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/board`);
		await page.getByTestId('opt-card-covers').check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		await gotoBoard(page);
		const menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Cover' }).click();
		const d = page.getByRole('dialog', { name: 'Cover of APP-9' });
		await d.getByRole('button', { name: 'Dusk gradient' }).click();
		await expect(page.getByText('Cover set')).toBeVisible();
		const cover = card(page, 'APP-9').locator('..').getByTestId('card-cover-color');
		await expect(cover).toHaveAttribute('data-cover', 'dusk');
		// Kept in the space settings, not in the issue body.
		const iid = (await mockItem(page, 'APP-9')).id as string;
		expect((await mockConfig(page)).config.covers).toEqual({ [iid]: 'dusk' });
		expect((await mockItem(page, 'APP-9')).body).not.toContain('boardapp:cover');

		await (await cardMenu(page, 'APP-9')).getByRole('menuitem', { name: 'Cover' }).click();
		await expect(d.getByRole('button', { name: 'Dusk gradient' })).toHaveAttribute('aria-pressed', 'true');
		await d.getByRole('button', { name: 'Remove cover' }).click();
		await expect(cover).toHaveCount(0);
		expect((await mockConfig(page)).config.covers).toEqual({ [iid]: '-' });
	});

	test('W5-14 sub-tasks expand on the parent card, the parent tag has a menu, done cards show a tick', async ({ page }) => {
		await gotoBoard(page);
		const toggle = page.getByRole('button', { name: /^Show sub-tasks of APP-12, 1 of 3 done/ });
		await toggle.click();
		const list = page.getByRole('list', { name: 'Sub-tasks of APP-12' });
		await expect(list.getByRole('link')).toHaveCount(3);
		await expect(list).toContainText('APP-13');
		await page.getByRole('button', { name: /^Hide sub-tasks of APP-12/ }).click();
		await expect(list).toHaveCount(0);

		await expect(card(page, 'APP-4')).toHaveAccessibleName(/, done$/);
		await expect(card(page, 'APP-4').locator('..').getByTestId('done-tick')).toBeVisible();
		await expect(card(page, 'APP-9').locator('..').getByTestId('done-tick')).toHaveCount(0);

		await page.getByRole('button', { name: 'Parent APP-2 Board and backlog, actions' }).first().click();
		await page.getByRole('menu', { name: 'Parent APP-2 actions' }).getByRole('menuitem', { name: 'Remove parent' }).click();
		await expect(page.getByText(/has no parent now/)).toBeVisible();
	});

	test('W5-15 card menu: change parent, labels and link through dialogs', async ({ page }) => {
		await gotoBoard(page);
		let menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Change parent' }).click();
		const pd = page.getByRole('dialog', { name: 'Parent of APP-9' });
		await pd.getByRole('textbox', { name: 'Search parents by key or title' }).fill('Billing');
		await pd.getByRole('button', { name: /APP-3/ }).click();
		await expect(page.getByText('APP-9 is now under APP-3')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).parentId).toBe('I_3');

		menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Labels' }).click();
		const ld = page.getByRole('dialog', { name: 'Labels of APP-9' });
		await ld.getByRole('combobox').or(ld.getByRole('textbox')).first().fill('ux');
		await ld.getByRole('button', { name: /^ux/ }).first().click();
		await ld.getByRole('button', { name: 'Done' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).labels.map((l: { name: string }) => l.name)).toContain('ux');

		menu = await cardMenu(page, 'APP-9');
		await menu.getByRole('menuitem', { name: 'Link work item' }).click();
		const kd = page.getByRole('dialog', { name: 'Link APP-9' });
		await kd.getByRole('combobox').selectOption('blocking');
		await kd.getByRole('textbox').fill('APP-11');
		await kd.getByRole('button', { name: /APP-11/ }).click();
		await expect(page.getByText('APP-9 blocks APP-11')).toBeVisible();
		expect((await mockItem(page, 'APP-11')).blockedBy).toContain('I_9');
	});

	test('W5-16 status chips list the work types whose workflow uses them', async ({ page }) => {
		await seedWith(
			page,
			`const c = m.spaces.get('sp_app').config; c.workflow.byType = { Bug: { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: [] } }; c.workflow.mode = 'restricted'; c.workflow.transitions = [{ from: 'st_todo', to: 'st_done' }];`
		);
		await page.goto(`/s/${SPACE}/settings/board`);
		const todo = page.getByLabel('Column To Do');
		await expect(todo.getByTestId('status-types')).toHaveText('Used by: All work types');
		const prog = page.getByLabel('Column In Progress');
		await expect(prog.getByTestId('status-types').first()).toHaveText('Used by: Bug');
	});
});
