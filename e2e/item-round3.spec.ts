// Item view, round 3: create a branch, clone, archive, convert, votes and watchers, rank, extra fields.
import type { Page } from '@playwright/test';
import { test, expect, mockItem, seedWith, SPACE } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item view round 3', () => {
	test('IR-2 restricted workflow: the status menu offers only allowed moves', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); s.config.workflow = { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: ['st_done'] };
			 Object.assign(s.items.find((x) => x.key === 'APP-9'), { statusId: 'st_todo', state: 'OPEN' });`
		);
		await openPage(page, 9);
		await page.getByRole('button', { name: /^Status: To Do, change status/ }).click();
		const menu = page.getByRole('menu');
		// Two status moves, then (wave 5) the View workflow and Add or edit statuses links.
		await expect(menu.getByRole('menuitem')).toHaveCount(4);
		await expect(menu.getByRole('menuitem', { name: 'View workflow' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'In Progress' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'Done' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'In Review' })).toHaveCount(0);
	});

	test('IR-3 custom fields: edit and clear values in the More fields group', async ({ page }) => {
		await openPage(page, 9);
		const more = page.getByRole('complementary', { name: 'More fields' });
		await more.getByRole('textbox', { name: 'Environment' }).fill('staging');
		await more.getByRole('textbox', { name: 'Environment' }).press('Enter');
		await more.getByRole('combobox', { name: 'Team' }).selectOption({ label: 'Mobile' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).custom).toEqual({ F_env: 'staging', F_team: 'o_mobile' });
		await page.reload();
		await expect(more.getByRole('textbox', { name: 'Environment' })).toHaveValue('staging');
		await more.getByRole('combobox', { name: 'Team' }).selectOption({ label: 'None' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).custom).toEqual({ F_env: 'staging' });
	});

	test('IR-4 clone: a related copy with the same fields', async ({ page }) => {
		await openPage(page, 9);
		const src = await mockItem(page, 'APP-9');
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Clone…' }).click();
		// Clone opens the options dialog (wave 5); the defaults copy the fields.
		await page.getByRole('dialog', { name: 'Clone APP-9' }).getByRole('button', { name: 'Clone' }).click();
		await expect(page.getByText(/^Cloned as APP-\d+/)).toBeVisible();
		const key = (await page.getByText(/^Cloned as APP-\d+/).textContent())!.match(/APP-\d+/)![0];
		const copy = await mockItem(page, key);
		expect(copy.title).toBe(`${src.title} (copy)`);
		expect(copy.priorityId).toBe(src.priorityId);
		expect(copy.labels.map((l: { name: string }) => l.name)).toEqual(src.labels.map((l: { name: string }) => l.name));
		expect((await mockItem(page, 'APP-9')).related).toContain(copy.id);
	});

	test('IR-5 split into a new item in the backlog', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Split…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Split APP-9' });
		await dlg.getByRole('textbox', { name: 'Summary of the new item' }).fill('Second half');
		await dlg.getByRole('combobox', { name: 'Sprint for the new item' }).selectOption({ label: 'Backlog' });
		await dlg.getByRole('button', { name: 'Split' }).click();
		await expect(page.getByText(/^Split into APP-\d+/)).toBeVisible();
		const key = (await page.getByText(/^Split into APP-\d+/).textContent())!.match(/APP-\d+/)![0];
		const part = await mockItem(page, key);
		expect(part.title).toBe('Second half');
		expect(part.sprintId).toBeNull();
		expect((await mockItem(page, 'APP-9')).related).toContain(part.id);
	});

	test('IR-6 convert to a sub-task and back', async ({ page }) => {
		await openPage(page, 9);
		const before = await mockItem(page, 'APP-9');
		test.skip(!!before.parentId, 'seed item already has a parent');
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Convert to sub-task…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Make APP-9 a sub-task' });
		await dlg.getByRole('textbox').fill('APP-1');
		await dlg.getByRole('button', { name: /APP-1\b/ }).first().click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).parentId).not.toBeNull();
		await page.reload();
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Convert to item' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).parentId).toBeNull();
	});

	test('IR-7 archive hides the item; restore brings it back', async ({ page }) => {
		await page.goto(`/s/${SPACE}/backlog`);
		await expect(page.getByText('APP-9', { exact: true }).first()).toBeVisible();
		await openPage(page, 9);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
		await expect(page.getByText('APP-9 archived')).toBeVisible();
		await page.goto(`/s/${SPACE}/backlog`);
		await expect(page.getByRole('heading', { name: /Backlog/ }).first()).toBeVisible();
		await expect(page.getByText('APP-9', { exact: true })).toHaveCount(0);
		await openPage(page, 8);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Show archived items…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Archived work items' });
		await dlg.getByRole('button', { name: 'Restore APP-9' }).click();
		await expect(dlg.getByText('Nothing is archived in this space.')).toBeVisible();
		expect((await mockItem(page, 'APP-9')).archived).toBeFalsy();
	});

	test('IR-8 rank to top and bottom from the item menu', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Rank to top' }).click();
		await expect(page.getByText('APP-9 ranked to the top')).toBeVisible();
		const top = await page.evaluate(() => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: { key: string; position: number }[] }> } }).__mock;
			return [...m.spaces.get('sp_app')!.items].sort((a, b) => a.position - b.position)[0]!.key;
		});
		expect(top).toBe('APP-9');
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Rank to bottom' }).click();
		await expect(page.getByText('APP-9 ranked to the bottom')).toBeVisible();
		const last = await page.evaluate(() => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: { key: string; position: number }[] }> } }).__mock;
			return [...m.spaces.get('sp_app')!.items].sort((a, b) => a.position - b.position).at(-1)!.key;
		});
		expect(last).toBe('APP-9');
	});

	test('IR-9 vote, and add and remove a watcher', async ({ page }) => {
		await openPage(page, 9);
		const vote = page.getByRole('button', { name: /^Vote, \d+ votes?$/ });
		await expect(vote).toHaveAttribute('aria-pressed', 'false');
		await vote.click();
		await expect(page.getByRole('button', { name: 'Vote, 1 vote' })).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(async () => (await mockItem(page, 'APP-9')).voters).toEqual(['alex-dev']);
		await page.getByRole('button', { name: /^Watchers: \d+/ }).click();
		const list = page.getByRole('group', { name: 'Watchers' });
		await list.getByRole('combobox', { name: 'Add a watcher' }).selectOption({ index: 1 });
		await expect.poll(async () => ((await mockItem(page, 'APP-9')).watchers ?? []).length).toBe(1);
		const who = (await mockItem(page, 'APP-9')).watchers[0];
		// The menu stays open while the list refreshes.
		await expect(page.getByRole('button', { name: 'Watchers: 1' })).toHaveAttribute('aria-expanded', 'true');
		await list.getByRole('button', { name: `Stop ${who} watching` }).click();
		await expect.poll(async () => ((await mockItem(page, 'APP-9')).watchers ?? []).length).toBe(0);
	});

	test('IR-10 done child items are struck through', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); const p = s.items.find((x) => x.key === 'APP-9');
			 Object.assign(s.items.find((x) => x.key === 'APP-2'), { parentId: p.id, state: 'CLOSED', statusId: 'st_done' });`
		);
		await openPage(page, 9);
		const row = page.getByRole('table', { name: 'Child work items' }).locator('tr[data-done="true"]').filter({ hasText: 'APP-2' });
		await expect(row).toBeVisible();
		await expect(row.locator('span.line-through')).toBeVisible();
	});

	test('IR-11 affects versions and start date in Details', async ({ page }) => {
		await openPage(page, 9);
		const details = page.getByRole('complementary', { name: 'Details' });
		const add = details.getByRole('combobox', { name: 'Add an affects version' });
		const first = (await add.locator('option').nth(1).textContent())!;
		await add.selectOption({ index: 1 });
		await expect(details.getByRole('button', { name: `Remove affects version ${first}` })).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).labels.map((l: { name: string }) => l.name)).toContain(`affects:${first}`);
		await details.getByLabel('Start date').fill('2026-12-14');
		await details.getByLabel('Start date').blur();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).custom?.F_start).toBe('2026-12-14');
		await page.reload();
		await expect(page.getByRole('complementary', { name: 'Details' }).getByLabel('Start date')).toHaveValue('2026-12-14');
		// Start date is not repeated in More fields.
		await expect(page.getByRole('complementary', { name: 'More fields' }).getByLabel('Start date')).toHaveCount(0);
	});

	test('IR-12 web links: add and remove; the description keeps them', async ({ page }) => {
		await openPage(page, 9);
		const sec = page.getByRole('region', { name: 'Web links' });
		await sec.getByRole('button', { name: 'Add a web link' }).click();
		await sec.getByRole('textbox', { name: 'Web link URL' }).fill('https://example.com/spec');
		await sec.getByRole('textbox', { name: 'Web link text' }).fill('Design spec');
		await sec.getByRole('button', { name: 'Add link' }).click();
		await expect(sec.getByRole('link', { name: 'Design spec' })).toHaveAttribute('href', 'https://example.com/spec');
		await expect.poll(async () => (await mockItem(page, 'APP-9')).body).toContain('- [Design spec](https://example.com/spec)');
		await sec.getByRole('button', { name: 'Remove web link Design spec' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).body).not.toContain('boardapp:links');
	});

	test('IR-13 smart links: a bare item link in a comment renders as a chip', async ({ page }) => {
		await openPage(page, 9);
		const target = await mockItem(page, 'APP-7');
		// GitHub autolinks bare URLs; the mock's Markdown does not, so the link text is the URL itself.
		const url = `https://github.com/${target.repoName}/issues/${target.number}`;
		await page.getByRole('textbox', { name: 'New comment' }).fill(`See [${url}](${url})`);
		await page.getByRole('button', { name: 'Comment', exact: true }).click();
		const chip = page.locator('.smart-link').filter({ hasText: 'APP-7' });
		await expect(chip).toBeVisible();
		await expect(chip).toContainText(target.title);
	});

	test('IR-14 presence: avatars of others viewing the item', async ({ page }) => {
		await openPage(page, 7);
		await expect(page.getByRole('group', { name: /^Also viewing: / })).toBeVisible();
		await openPage(page, 9);
		await expect(page.getByRole('group', { name: /^Also viewing: / })).toHaveCount(0);
	});

	test('IR-15 share with a person posts a mention comment', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Share APP-9' }).click();
		await page.getByRole('menuitem', { name: 'Share with a person…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Share APP-9' });
		await dlg.getByRole('combobox', { name: 'Person' }).selectOption({ index: 1 });
		const login = (await dlg.getByRole('combobox', { name: 'Person' }).inputValue())!;
		await dlg.getByRole('textbox', { name: 'Message (optional)' }).fill('Can you take a look?');
		await dlg.getByRole('button', { name: 'Share' }).click();
		await expect(page.getByText(`Shared APP-9 with @${login}`)).toBeVisible();
		await expect(page.getByRole('listitem').filter({ hasText: 'shared this work item with you' })).toContainText('Can you take a look?');
	});

	test('IR-16 deployments of linked pull requests in the Development panel', async ({ page }) => {
		await openPage(page, 7);
		const list = page.getByRole('complementary', { name: 'Development' }).getByRole('list', { name: 'Deployments' });
		await expect(list.getByRole('link', { name: 'production' })).toHaveAttribute('href', 'https://app.example.com');
		await expect(list.getByRole('listitem')).toHaveCount(2);
	});

	test('IR-17 keys on an open item: w watch, l labels, p priority, s status', async ({ page }) => {
		await openPage(page, 9);
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		const watch = page.getByRole('button', { name: /^(Watch|Watching)$/ });
		const before = await watch.getAttribute('aria-pressed');
		await page.keyboard.press('w');
		await expect(watch).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
		await page.keyboard.press('l');
		await expect(page.getByRole('complementary', { name: 'Details' }).getByRole('textbox', { name: 'Add a label' })).toBeFocused();
		await page.keyboard.press('Escape');
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('p');
		await expect(page.getByRole('complementary', { name: 'Details' }).getByRole('combobox', { name: 'Priority' })).toBeFocused();
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('s');
		await expect(page.getByRole('menu')).toBeVisible();
	});

	test('IR-18 attachments: list view, insert into the description, download all as a zip', async ({ page }) => {
		const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
		await openPage(page, 12);
		const list = page.getByTestId('attachment-list');
		await page.getByTestId('attach-input').setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: PNG }]);
		await expect(list.getByRole('button', { name: 'Open shot.png' })).toBeVisible();
		await list.getByRole('button', { name: 'List view' }).click();
		await expect(list.getByRole('table', { name: 'Attachment list' })).toContainText('shot.png');
		// The view choice is remembered. Mock uploads live in memory only, so upload again after the reload (and before
		// the description points at the file, whose proxy URL a reloaded mock no longer knows).
		await page.reload();
		await page.getByTestId('attach-input').setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: PNG }]);
		await expect(list.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
		await list.getByRole('button', { name: 'Insert shot.png into the description' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-12')).body).toContain('shot.png');
		// Download all needs 2 or more files (covered in attachments-zip.spec.ts).
		await expect(list.getByRole('button', { name: /^Download all/ })).toHaveCount(0);
	});

	test('IR-1 create a branch from a work item and copy its name', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openPage(page, 9);
		const dev = page.getByRole('complementary', { name: 'Development' });
		await dev.getByRole('button', { name: 'Create branch' }).click();
		const input = dev.getByRole('textbox', { name: /Branch name/ });
		await expect(input).toHaveValue(/^APP-9-[a-z0-9-]+$/);
		await input.fill('APP-9-try-branch');
		await dev.getByRole('button', { name: 'Create branch' }).click();
		await expect(dev.getByRole('link', { name: 'APP-9-try-branch' })).toBeVisible();
		await dev.getByRole('button', { name: 'Copy branch name APP-9-try-branch' }).click();
		await expect(page.getByText('Branch name copied')).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('APP-9-try-branch');
	});
});
