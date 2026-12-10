// Feature round 3, board area: Kanban backlog (15), hide old done (16), parallel sprints (58).
import { test, expect, card, column, confirmDialog, drag, mockConfig, mockItem, seedWith, SPACE } from './fixtures';

const KANBAN = `const b = m.spaces.get('sp_app').config.boards[0]; b.type = 'kanban';`;

test.describe('Kanban backlog (15)', () => {
	test('KB-1 the first column moves to the backlog page; dragging into Selected for development puts it on the board', async ({ page }) => {
		await seedWith(page, `${KANBAN} b.kanbanBacklog = true;`);
		await page.goto(`/s/${SPACE}/board`);
		await expect(column(page, 'In Progress')).toBeVisible();
		await expect(column(page, 'To Do')).toHaveCount(0);
		await expect(card(page, 'APP-9')).toHaveCount(0);

		await page.getByRole('link', { name: 'Backlog' }).first().click();
		const backlog = page.getByRole('list', { name: 'Backlog' });
		const selected = page.getByRole('list', { name: 'Selected for development' });
		await expect(backlog.getByRole('link', { name: /APP-9\b/ })).toBeVisible();
		await expect(selected.getByRole('link', { name: /APP-8\b/ })).toBeVisible();
		await drag(page, backlog.getByRole('link', { name: /APP-9\b/ }), selected, 'top');
		await expect.poll(async () => (await mockItem(page, 'APP-9'))?.statusId).toBe('st_prog');
		await expect(selected.getByRole('link', { name: /APP-9\b/ })).toBeVisible();

		await page.goto(`/s/${SPACE}/board`);
		await expect(card(column(page, 'In Progress'), 'APP-9')).toBeVisible();
	});

	test('KB-2 board settings turn the Kanban backlog on and set the done cutoff', async ({ page }) => {
		await seedWith(page, KANBAN);
		await page.goto(`/s/${SPACE}/settings/board`);
		await page.getByRole('checkbox', { name: /Use a backlog/ }).check();
		await page.getByRole('spinbutton', { name: 'Days before done items leave the board' }).fill('7');
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.boards[0].kanbanBacklog).toBe(true);
		expect(config.boards[0].hideDoneAfterDays).toBe(7);
	});
});

test.describe('Hide old done items (16)', () => {
	test('HD-1 done items closed more than 14 days ago are hidden until Show older', async ({ page }) => {
		await seedWith(
			page,
			`${KANBAN} const it = m.spaces.get('sp_app').items; const old = new Date(Date.now() - 30 * 86400000).toISOString(); const fresh = new Date(Date.now() - 2 * 86400000).toISOString();
			it.find((x) => x.key === 'APP-4').closedAt = old; it.find((x) => x.key === 'APP-25').closedAt = fresh;`
		);
		await page.goto(`/s/${SPACE}/board`);
		const done = column(page, 'Done');
		await expect(card(done, 'APP-25')).toBeVisible();
		await expect(card(done, 'APP-4')).toHaveCount(0);
		await page.getByRole('button', { name: 'Show older (1 done)' }).click();
		await expect(card(done, 'APP-4')).toBeVisible();
		await page.getByRole('button', { name: /Hide done items older than 14 days/ }).click();
		await expect(card(done, 'APP-4')).toHaveCount(0);
	});
});

test.describe('Parallel sprints (58)', () => {
	test('PS-1 with parallel sprints on, the board picks between active sprints', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); s.config.boards[0].parallelSprints = true; s.sprints.find((x) => x.id === 'it_2').state = 'active'; m.syncSprintConfig && m.syncSprintConfig(s);`
		);
		await page.goto(`/s/${SPACE}/board`);
		const picker = page.getByRole('combobox', { name: 'Sprint shown on the board' });
		await expect(picker).toBeVisible();
		await expect(card(page, 'APP-8')).toBeVisible();
		await picker.selectOption('it_2');
		await expect(card(page, 'APP-16')).toBeVisible();
		await expect(card(page, 'APP-8')).toHaveCount(0);
		await expect(page).toHaveURL(/sprint=it_2/);
	});

	test('PS-2 board settings turn parallel sprints on', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/board`);
		await page.getByRole('checkbox', { name: /Allow parallel sprints/ }).check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		expect((await mockConfig(page)).config.boards[0].parallelSprints).toBe(true);
	});
});

test.describe('Restricted workflow on the board (10)', () => {
	test('RW-1 columns the card cannot move to are dimmed and refuse the drop', async ({ page }) => {
		await seedWith(
			page,
			`m.spaces.get('sp_app').config.workflow = { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: [] };`
		);
		await page.goto(`/s/${SPACE}/board`);
		const from = card(column(page, 'To Do'), 'APP-9');
		const a = (await from.boundingBox())!;
		await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
		await page.mouse.down();
		await page.mouse.move(a.x + a.width / 2 + 6, a.y + a.height / 2 + 6, { steps: 4 });
		await expect(column(page, 'Ready for Testing')).toHaveClass(/col-blocked/);
		await expect(column(page, 'In Progress')).not.toHaveClass(/col-blocked/);
		const t = (await column(page, 'Ready for Testing').boundingBox())!;
		await page.mouse.move(t.x + t.width / 2, t.y + 120, { steps: 15 });
		await page.mouse.up();
		await page.waitForTimeout(400);
		expect((await mockItem(page, 'APP-9'))?.statusId).toBe('st_todo');

		await drag(page, card(column(page, 'To Do'), 'APP-9'), column(page, 'In Progress'));
		await expect.poll(async () => (await mockItem(page, 'APP-9'))?.statusId).toMatch(/st_prog|st_review/);
	});
});

test.describe('Scope change warning (57)', () => {
	test('SC-1 moving backlog work into the active sprint warns about the scope change', async ({ page }) => {
		await page.goto(`/s/${SPACE}/backlog`);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		await backlog.getByRole('link', { name: /APP-22\b/ }).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Move to APP Sprint 1' }).click();
		await expect(page.getByText('Scope change: APP-22 (1 pts) added to APP Sprint 1, which has already started.')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-22'))?.sprintId).toBe('it_1');
	});
});

test.describe('Collapse, board query, cards, copy settings (47, 48, 44, 49)', () => {
	test('CO-1 collapse a column and all swimlanes', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		await page.getByRole('button', { name: 'Collapse Ready for Testing' }).click();
		await expect(page.getByRole('region', { name: 'Ready for Testing, collapsed, 2 items' })).toBeVisible();
		await expect(card(page, 'APP-10')).toHaveCount(0);
		await page.reload();
		await expect(page.getByRole('button', { name: 'Expand Ready for Testing' })).toBeVisible();
		await page.getByRole('button', { name: 'Expand Ready for Testing' }).click();
		await expect(card(page, 'APP-10')).toBeVisible();

		await page.goto(`/s/${SPACE}/board?lanes=assignee`);
		await page.getByRole('button', { name: 'Collapse all' }).click();
		await expect(page.locator('[data-card-id]')).toHaveCount(0);
		await page.getByRole('button', { name: 'Expand all' }).click();
		await expect(card(page, 'APP-10')).toBeVisible();
	});

	test('CO-2 board query, card fields and colours from the board settings', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/board`);
		await page.getByRole('combobox', { name: 'Board query' }).fill('type = Bug');
		await page.getByRole('checkbox', { name: 'Sprint', exact: true }).check();
		await page.getByRole('combobox', { name: 'Colour cards by' }).selectOption('priority');
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Board settings saved')).toBeVisible();
		const b = (await mockConfig(page)).config.boards[0];
		expect(b.filter).toBe('type = Bug');
		expect(b.card).toMatchObject({ fields: ['sprint'], colorBy: 'priority' });

		await page.goto(`/s/${SPACE}/board`);
		await expect(card(page, 'APP-7')).toBeVisible();
		await expect(card(page, 'APP-8')).toHaveCount(0);
		// The card's visible content sits next to its link, inside the card box (the link's parent).
		await expect(card(page, 'APP-7').locator('..').locator('[data-card-extras]')).toContainText('Sprint: APP Sprint 1');
		await expect(card(page, 'APP-7')).toHaveAttribute('data-stripe', /^#/);
	});

	test('CO-3 copy the board settings into another space', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); const c = JSON.parse(JSON.stringify(s)); c.space.id = 'sp_two'; c.space.key = 'TWO'; c.space.name = 'Second space'; c.config.key = 'TWO'; c.config.boards[0].columns = []; c.config.boards[0].name = 'TWO board'; m.spaces.set('sp_two', c);`
		);
		await page.goto(`/s/${SPACE}/settings/board`);
		await page.getByRole('button', { name: 'Copy to another space' }).click();
		await page.getByRole('dialog', { name: 'Copy board settings' }).getByRole('button', { name: 'Copy settings' }).click();
		await expect(page.getByText('Board settings copied to Second space')).toBeVisible();
		const cols = await page.evaluate(() => (window as unknown as { __mock: { spaces: Map<string, { config: { boards: { name: string; columns: { name: string }[] }[] } }> } }).__mock.spaces.get('sp_two')!.config.boards[0]);
		expect(cols.name).toBe('TWO board');
		expect(cols.columns.map((c) => c.name)).toEqual(['To Do', 'In Progress', 'Ready for Testing', 'Done']);
	});
});

test.describe('Keys, backlog divider, new item under the selection (32, 54, 55)', () => {
	test('KY-1 n, p, e and o on the board', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		await expect(card(page, 'APP-9')).toBeVisible();
		await page.getByRole('heading', { level: 1 }).first().click();
		await page.keyboard.press('n');
		await expect(page).toHaveURL(/item=\d+/);
		const first = new URL(page.url()).searchParams.get('item');
		await page.keyboard.press('Escape');
		await page.goto(`/s/${SPACE}/board?item=${first}`);
		await page.getByRole('heading', { level: 1 }).first().click();
		await page.keyboard.press('n');
		await expect(page).not.toHaveURL(new RegExp(`item=${first}(&|$)`));
		const second = new URL(page.url()).searchParams.get('item');
		await page.getByRole('heading', { level: 1 }).first().click();
		await page.keyboard.press('e');
		await expect(page.locator(`[id^="f-points-"]`).first()).toBeFocused();
		await page.getByRole('heading', { level: 1 }).first().click();
		await page.keyboard.press('o');
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/item/${second}`));
	});

	test('KY-2 drag the backlog divider to move the top items into the sprint above', async ({ page }) => {
		await page.goto(`/s/${SPACE}/backlog`);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		const rows = backlog.locator('[data-row-id]');
		await expect(rows.nth(2)).toBeVisible();
		await rows.nth(2).scrollIntoViewIfNeeded();
		const firstTwo = await rows.evaluateAll((els) => els.slice(0, 2).map((e) => e.getAttribute('data-row-id')));
		const divider = page.getByRole('separator', { name: /Divider: drag down/ });
		const d = (await divider.boundingBox())!;
		const second = (await rows.nth(1).boundingBox())!;
		await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
		await page.mouse.down();
		await page.mouse.move(d.x + d.width / 2, second.y + second.height - 2, { steps: 10 });
		await expect(divider).toContainText('Move 2 items into APP Sprint 2');
		await page.mouse.up();
		await expect(page.getByText('Moved 2 items into APP Sprint 2')).toBeVisible();
		const st = await page.evaluate((ids) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: { id: string; sprintId: string | null }[] }> } }).__mock;
			return m.spaces.get('sp_app')!.items.filter((i) => ids.includes(i.id)).map((i) => i.sprintId);
		}, firstTwo as string[]);
		expect(st).toEqual(['it_2', 'it_2']);

		// Keyboard: arrow down once, Enter.
		await divider.focus();
		await page.keyboard.press('ArrowDown');
		await expect(divider).toContainText('Move 1 item into APP Sprint 2');
		await page.keyboard.press('Enter');
		await expect(page.getByText('Moved 1 item into APP Sprint 2')).toBeVisible();
	});

	test('KY-3 a new backlog item lands under the selected row', async ({ page }) => {
		await page.goto(`/s/${SPACE}/backlog`);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		const keys = () => backlog.locator('[data-row-id] a').evaluateAll((els) => els.map((e) => (e.textContent ?? '').match(/APP-\d+/)?.[0]).filter(Boolean));
		await expect(backlog.locator('[data-row-id]').first()).toBeVisible();
		const before = await keys();
		const anchorKey = before[0]!;
		await backlog.getByRole('link', { name: new RegExp(`${anchorKey}\\b`) }).click({ modifiers: ['ControlOrMeta'] });
		await backlog.getByRole('button', { name: 'Create', exact: true }).click();
		await page.getByRole('textbox', { name: 'New item title' }).fill('Lands under the selection');
		await page.keyboard.press('Enter');
		await expect(backlog.getByText('Lands under the selection')).toBeVisible();
		await expect.poll(async () => {
			const titles = await backlog.locator('[data-row-id]').allTextContents();
			const i = titles.findIndex((t) => t.includes(anchorKey));
			return titles[i + 1]?.includes('Lands under the selection') ?? false;
		}).toBe(true);
	});
});

test.describe('Bulk move, type and watch (80)', () => {
	test('BK-1 bulk move into the active sprint warns, bulk change type and bulk watch', async ({ page }) => {
		await page.goto(`/s/${SPACE}/backlog`);
		await page.getByRole('link', { name: /APP-22\b/ }).click({ modifiers: ['ControlOrMeta'] });
		await page.getByRole('link', { name: /APP-23\b/ }).click({ modifiers: ['ControlOrMeta'] });
		const bar = page.getByRole('toolbar', { name: 'Bulk actions' });
		await expect(bar).toContainText('2 selected');
		await bar.getByRole('combobox', { name: 'Move to sprint' }).selectOption('it_1');
		await expect(page.getByText('Scope change: 2 items (2 pts) added to APP Sprint 1, which has already started.')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-23'))?.sprintId).toBe('it_1');

		await page.getByRole('link', { name: /APP-22\b/ }).click({ modifiers: ['ControlOrMeta'] });
		await page.getByRole('link', { name: /APP-23\b/ }).click({ modifiers: ['ControlOrMeta'] });
		await bar.getByRole('combobox', { name: 'Change work type' }).selectOption('Bug');
		await expect(page.getByText('Changed to Bug: 2 items')).toBeVisible();
		expect((await mockItem(page, 'APP-22'))?.type).toBe('Bug');

		await page.getByRole('link', { name: /APP-22\b/ }).click({ modifiers: ['ControlOrMeta'] });
		await bar.getByRole('button', { name: 'More bulk actions' }).click();
		await page.getByRole('menuitem', { name: 'Watch' }).click();
		await expect(page.getByText('Watching: 1 item')).toBeVisible();
		expect((await mockItem(page, 'APP-22'))?.watching).toBe(true);
	});
});

test.describe('Sprint order, reopen and delete (56)', () => {
	test('SO-1 move a future sprint up, then delete a completed sprint', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); s.sprints.push({ id: 'it_3', title: 'APP Sprint 3', startDate: '2026-12-29', duration: 14, state: 'future', goal: null, completedAt: null }); m.syncSprintConfig(s);`
		);
		await page.goto(`/s/${SPACE}/backlog`);
		const titles = () => page.getByRole('heading', { level: 2, name: /^APP Sprint \d$/ }).allTextContents();
		await expect.poll(titles).toEqual(['APP Sprint 1', 'APP Sprint 2', 'APP Sprint 3']);
		await page.getByRole('button', { name: 'APP Sprint 3 actions' }).click();
		await page.getByRole('menuitem', { name: 'Move sprint up' }).click();
		await expect.poll(titles).toEqual(['APP Sprint 1', 'APP Sprint 3', 'APP Sprint 2']);
		expect((await mockConfig(page)).config.sprints.it_3.order).toBe(0);

		// Reopening needs the active sprint finished first, so delete instead.
		await page.getByRole('button', { name: /Completed sprints/ }).click();
		await page.getByRole('button', { name: 'APP Sprint 0 actions' }).click();
		await expect(page.getByRole('menuitem', { name: 'Reopen sprint' })).toBeDisabled();
		await page.getByRole('menuitem', { name: 'Delete sprint' }).click();
		await confirmDialog(page, 'Delete APP Sprint 0 from the app?').getByRole('button', { name: 'Delete sprint' }).click();
		await expect(page.getByRole('button', { name: /Completed sprints/ })).toHaveCount(0);
		expect((await mockConfig(page)).config.sprints.it_0.hidden).toBe(true);
	});

	test('SO-2 reopen a completed sprint when none is active', async ({ page }) => {
		await seedWith(page, `const s = m.spaces.get('sp_app'); s.sprints.find((x) => x.id === 'it_1').state = 'future'; m.syncSprintConfig(s);`);
		await page.goto(`/s/${SPACE}/backlog`);
		await page.getByRole('button', { name: /Completed sprints/ }).click();
		await page.getByRole('button', { name: 'APP Sprint 0 actions' }).click();
		await page.getByRole('menuitem', { name: 'Reopen sprint' }).click();
		await expect(page.getByText('APP Sprint 0 is active again')).toBeVisible();
		await expect(page.getByRole('heading', { level: 2, name: 'APP Sprint 0' })).toBeVisible();
		const st = await mockConfig(page);
		expect(st.sprints.find((x: { id: string }) => x.id === 'it_0').state).toBe('active');
	});
});
