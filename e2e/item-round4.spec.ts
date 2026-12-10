// Item view, round 4: child item table, workflow transition rules (transition screen, who can move, assign on move),
// clones / causes links, link to a comment, pinned fields / find a field / field layout, direct field keys.
import type { Page } from '@playwright/test';
import { test, expect, mockConfig, mockItem, seedWith, SPACE } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item view round 4', () => {
	test('I4-1 child table: columns remembered, sorting, inline status change, progress bar', async ({ page }) => {
		await openPage(page, 12);
		const table = page.getByRole('table', { name: 'Child work items' });
		await expect(table.getByRole('row')).toHaveCount(4);
		await expect(page.getByRole('progressbar', { name: 'Child items done' })).toHaveAttribute('aria-valuenow', '1');
		await expect(table.getByRole('columnheader', { name: 'Assignee' })).toBeVisible();
		await expect(table.getByRole('columnheader', { name: 'Sprint' })).toHaveCount(0);

		// Column picker: add Sprint, drop Assignee; the choice survives a reload.
		await page.getByRole('button', { name: 'Choose child table columns' }).click();
		await page.getByRole('menuitemcheckbox', { name: 'Sprint' }).click();
		await page.getByRole('menuitemcheckbox', { name: 'Assignee' }).click();
		await page.keyboard.press('Escape');
		await expect(table.getByRole('columnheader', { name: 'Sprint' })).toBeVisible();
		await expect(table.getByRole('columnheader', { name: 'Assignee' })).toHaveCount(0);
		await page.reload();
		await expect(page.getByRole('table', { name: 'Child work items' }).getByRole('columnheader', { name: 'Sprint' })).toBeVisible();
		await expect(page.getByRole('table', { name: 'Child work items' }).getByRole('columnheader', { name: 'Assignee' })).toHaveCount(0);

		// Sorting by key: descending on the second click.
		const keys = () => table.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-key')));
		await expect.poll(keys).toEqual(['APP-13', 'APP-14', 'APP-15']);
		await table.getByRole('button', { name: 'Key' }).click();
		await table.getByRole('button', { name: /^Key/ }).click();
		await expect(table.getByRole('columnheader', { name: /^Key/ })).toHaveAttribute('aria-sort', 'descending');
		await expect.poll(keys).toEqual(['APP-15', 'APP-14', 'APP-13']);

		// Inline status change moves the child and the progress bar follows.
		await table.getByRole('combobox', { name: 'Status of APP-14' }).selectOption({ label: 'Done' });
		await expect.poll(async () => (await mockItem(page, 'APP-14')).statusId).toBe('st_done');
		await expect(page.getByRole('progressbar', { name: 'Child items done' })).toHaveAttribute('aria-valuenow', '2');
	});

	test('I4-2 transition screen asks for required fields, then assigns and comments', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app');
			 s.config.workflow.rules = [{ id: 'r1', from: '*', to: 'st_done', require: ['resolution', 'comment', 'assignee'] }];
			 Object.assign(s.items.find((x) => x.key === 'APP-22'), { assignees: [] });`
		);
		await openPage(page, 22);
		await page.getByRole('button', { name: /^Status: To Do, change status/ }).click();
		await page.getByRole('menuitem', { name: 'Done' }).click();
		const dlg = page.getByRole('dialog', { name: 'Move APP-22 to Done' });
		await expect(dlg).toBeVisible();
		const move = page.getByRole('button', { name: 'Move', exact: true });
		await expect(move).toBeDisabled();
		await dlg.getByRole('combobox', { name: 'Resolution' }).selectOption({ label: "Won't do" });
		await dlg.getByRole('combobox', { name: 'Assignee' }).selectOption({ index: 1 });
		await dlg.getByRole('textbox', { name: 'Comment' }).fill('Out of scope for this release');
		await move.click();
		await expect(dlg).toBeHidden();
		await expect.poll(async () => (await mockItem(page, 'APP-22')).statusId).toBe('st_done');
		const it = await mockItem(page, 'APP-22');
		expect(it.stateReason).toBe('NOT_PLANNED');
		expect(it.assignees).toHaveLength(1);
		await expect(page.getByText('Out of scope for this release')).toBeVisible();
	});

	test('I4-3 cancelling the transition screen leaves the item where it was', async ({ page }) => {
		await seedWith(page, `m.spaces.get('sp_app').config.workflow.rules = [{ id: 'r1', from: '*', to: 'st_prog', require: ['comment'] }];`);
		await openPage(page, 22);
		await page.getByRole('button', { name: /^Status: To Do, change status/ }).click();
		await page.getByRole('menuitem', { name: 'In Progress' }).click();
		await page.getByRole('dialog', { name: 'Move APP-22 to In Progress' }).getByRole('button', { name: 'Cancel' }).click();
		await expect(page.getByRole('dialog', { name: /^Move APP-22/ })).toBeHidden();
		expect((await mockItem(page, 'APP-22')).statusId).toBe('st_todo');
	});

	test('I4-4 who can move: the status menu leaves out a move I may not make; assign on move', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app');
			 s.config.workflow.rules = [
			   { id: 'r1', from: '*', to: 'st_review', allow: { roles: ['maintain'], users: ['sam-ortiz'] } },
			   { id: 'r2', from: '*', to: 'st_prog', assign: { kind: 'mover' } }
			 ];
			 Object.assign(s.items.find((x) => x.key === 'APP-23'), { assignees: [] });`
		);
		await openPage(page, 23);
		await page.getByRole('button', { name: /^Status: To Do, change status/ }).click();
		await expect(page.getByRole('menuitem', { name: 'In Review' })).toHaveCount(0);
		await page.getByRole('menuitem', { name: 'In Progress' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-23')).assignees.map((a: { login: string }) => a.login)).toEqual(['alex-dev']);
	});

	test('I4-9 Details: pin a field to the top (kept after reload), find a field', async ({ page }) => {
		await openPage(page, 9);
		const details = page.getByRole('complementary', { name: 'Details' });
		const order = () => details.locator('[data-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-field')));
		await expect.poll(async () => (await order())[0]).toBe('assignee');
		await details.locator('[data-field="due"]').hover();
		await details.locator('[data-field="due"]').getByRole('button', { name: 'Pin to the top' }).click();
		await expect.poll(async () => (await order())[0]).toBe('due');
		await page.reload();
		await expect.poll(async () => (await order())[0]).toBe('due');
		await expect(details.locator('[data-field="due"]').getByRole('button', { name: 'Unpin' })).toHaveAttribute('aria-pressed', 'true');

		await details.getByRole('searchbox', { name: 'Find a field' }).fill('version');
		await expect.poll(order).toEqual(['fixVersions', 'affects']);
		await details.getByRole('searchbox', { name: 'Find a field' }).fill('zzz');
		await expect(details.getByText('No fields match "zzz".')).toBeVisible();
		await details.getByRole('searchbox', { name: 'Find a field' }).fill('');
		await details.locator('[data-field="due"]').getByRole('button', { name: 'Unpin' }).click();
		await expect.poll(async () => (await order())[0]).toBe('assignee');
	});

	test('I4-10 field layout per work type: hide and reorder on the Fields page, the item view follows', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/fields`);
		const section = page.getByRole('region', { name: 'Field layout' });
		await section.getByLabel('Work type').selectOption('Story');
		await section.getByRole('checkbox', { name: 'Show Labels' }).uncheck();
		await section.getByRole('button', { name: 'Move Priority up' }).click();
		await section.getByRole('button', { name: 'Move Priority up' }).click();
		await section.getByRole('button', { name: 'Save layout' }).click();
		await expect(page.getByText('Field layout for Story saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.fieldLayouts.Story.hidden).toEqual(['labels']);
		expect(config.fieldLayouts.Story.order.slice(0, 6)).toEqual(['assignee', 'labels', 'parent', 'sprint', 'priority', 'points']);

		await openPage(page, 9); // APP-9 is a Story
		const details = page.getByRole('complementary', { name: 'Details' });
		const order = () => details.locator('[data-field]').evaluateAll((els) => els.map((e) => e.getAttribute('data-field')));
		await expect.poll(async () => (await order()).slice(0, 4)).toEqual(['assignee', 'parent', 'sprint', 'priority']);
		expect(await order()).not.toContain('labels');
		await openPage(page, 7); // a Bug keeps the default layout
		await expect.poll(async () => (await order()).slice(0, 2)).toEqual(['assignee', 'labels']);
	});

	test('I4-11 direct field keys: Shift+P parent, Shift+S sprint, Shift+D due date; listed under ?', async ({ page }) => {
		await openPage(page, 9);
		await page.locator('body').click({ position: { x: 5, y: 300 } });
		await page.keyboard.press('Shift+P');
		await expect(page.getByRole('combobox', { name: 'Parent' })).toBeFocused();
		await page.keyboard.press('Escape');
		await page.locator('body').click({ position: { x: 5, y: 300 } });
		await page.keyboard.press('Shift+S');
		await expect(page.getByRole('combobox', { name: 'Sprint' })).toBeFocused();
		await page.getByRole('combobox', { name: 'Sprint' }).selectOption({ label: 'Backlog (no sprint)' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).sprintId).toBeNull();
		await page.locator('body').click({ position: { x: 5, y: 300 } });
		await page.keyboard.press('Shift+D');
		await expect(page.getByRole('complementary', { name: 'Details' }).locator('input[type="date"][id^="f-due-"]')).toBeFocused();
		await page.locator('body').click({ position: { x: 5, y: 300 } });
		await page.keyboard.press('Shift+?');
		const dlg = page.getByRole('dialog', { name: /Keyboard shortcuts/ });
		await expect(dlg.getByText('Change the parent of the open item')).toBeVisible();
		await expect(dlg.getByText('Change the sprint of the open item')).toBeVisible();
		await expect(dlg.getByText('Change the due date of the open item')).toBeVisible();
	});

	test('I4-6 clones and causes links: add, shown on both items, remove', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Add a link' }).click();
		await page.getByRole('menuitem', { name: 'Causes…' }).click();
		await expect(page.getByText('This item causes')).toBeVisible();
		await page.getByRole('textbox', { name: 'Search by key or title' }).fill('APP-23');
		await page.getByRole('button', { name: /APP-23\b/ }).first().click();
		const linked = page.locator('section', { has: page.getByRole('heading', { name: 'Linked work items' }) });
		await expect(linked.getByRole('heading', { name: 'causes', exact: true })).toBeVisible();
		await expect(linked.getByRole('link', { name: 'APP-23' })).toBeVisible();
		expect((await mockItem(page, 'APP-9')).body).toContain('<!-- boardapp:rel causes I_23 APP-23 -->');
		expect((await mockItem(page, 'APP-23')).body).toContain('<!-- boardapp:rel is caused by I_9 APP-9 -->');

		await openPage(page, 23);
		const other = page.locator('section', { has: page.getByRole('heading', { name: 'Linked work items' }) });
		await expect(other.getByRole('heading', { name: 'is caused by', exact: true })).toBeVisible();
		await other.getByRole('button', { name: 'Remove link to APP-9' }).click();
		await expect(other.getByRole('heading', { name: 'is caused by', exact: true })).toHaveCount(0);
		await expect.poll(async () => (await mockItem(page, 'APP-9')).body).not.toContain('boardapp:rel');
	});

	test('I4-7 clone records a clones link on both items', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Clone…' }).click();
		await page.getByRole('dialog', { name: 'Clone APP-9' }).getByRole('button', { name: 'Clone' }).click();
		await expect(page.getByText(/^Cloned as APP-\d+/)).toBeVisible();
		const key = (await page.getByText(/^Cloned as APP-\d+/).textContent())!.match(/APP-\d+/)![0];
		await expect.poll(async () => (await mockItem(page, key)).body).toContain('<!-- boardapp:rel clones I_9 APP-9 -->');
		await expect(page.getByRole('heading', { name: 'is cloned by', exact: true })).toBeVisible();
	});

	test('I4-8 link to a single comment: copy, then the link scrolls to it and highlights it', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openPage(page, 7);
		await page.getByRole('button', { name: 'Copy link to this comment by sam-ortiz' }).click();
		await expect(page.getByText('Link to comment copied')).toBeVisible();
		const link = await page.evaluate(() => navigator.clipboard.readText());
		expect(link).toMatch(/\/browse\/APP-7#comment-C_1$/);
		await page.goto('/browse/APP-7#comment-C_1');
		await expect(page).toHaveURL(/\/s\/APP\/item\/7#comment-C_1$/);
		const c = page.locator('#comment-C_1');
		await expect(c).toHaveAttribute('data-highlighted', 'true');
		await expect(c).toBeInViewport();
	});

	test('I4-5 workflow settings: add a rule and save it', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/workflow`);
		const rules = page.getByRole('region', { name: 'Rules' });
		await expect(rules.getByText('No rules yet.')).toBeVisible();
		await rules.getByRole('button', { name: 'Add a rule' }).click();
		await rules.getByRole('combobox', { name: 'Rule 1 to' }).selectOption({ label: 'Done' });
		await rules.getByRole('checkbox', { name: 'Comment' }).check();
		await rules.getByLabel('Assign on move').selectOption({ label: 'The reporter' });
		await rules.getByRole('checkbox', { name: 'Limit who can move' }).check();
		await rules.getByRole('checkbox', { name: 'write' }).uncheck();
		await rules.getByRole('textbox', { name: 'Rule 1 people' }).fill('@sam-ortiz, kim');
		await rules.getByRole('button', { name: 'Save rules' }).click();
		await expect(page.getByText('Transition rules saved')).toBeVisible();
		const { config } = await mockConfig(page);
		expect(config.workflow.rules).toEqual([
			{ id: expect.any(String), from: '*', to: 'st_done', require: ['comment'], assign: { kind: 'reporter' }, allow: { roles: ['admin', 'maintain'], users: ['sam-ortiz', 'kim'] } }
		]);
		// Saving the transition matrix keeps the rules.
		await page.getByRole('radio', { name: /Restricted/ }).check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Workflow saved')).toBeVisible();
		expect((await mockConfig(page)).config.workflow.rules).toHaveLength(1);
	});
});
