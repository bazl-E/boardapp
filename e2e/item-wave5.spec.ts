// Wave 5 batch B, item view (mock): work type from the breadcrumb, status menu links, choose an existing
// sub-task, assignee and parent pickers, duplicates links, create a linked item, history with old and new values,
// activity order, replies, starter chips and mention chips, clone with options, move to another space,
// delete all attachments, typed delete with Archive instead, print and export, panel resize.
import type { Page } from '@playwright/test';
import { card, confirmDialog, expect, gotoBoard, mockItem, panel, SPACE, test } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}
async function more(page: Page, item: string) {
	await page.getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: item }).click();
}
const mockComments = (page: Page, iid: string) =>
	page.evaluate((id) => {
		const m = (window as unknown as { __mock: { spaces: Map<string, { comments: Record<string, { id: string; body: string }[]> }> } }).__mock;
		return JSON.parse(JSON.stringify(m.spaces.get('sp_app')!.comments[id] ?? []));
	}, iid) as Promise<{ id: string; body: string }[]>;

test.describe('item view wave 5', () => {
	test('W5B-1 change the work type from the breadcrumb icon (row 60)', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Work type: Story, change work type' }).click();
		// Only types of the same level: no Epic, no Subtask.
		await expect(page.getByRole('menuitem', { name: 'Epic' })).toHaveCount(0);
		await page.getByRole('menuitem', { name: 'Task' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).type).toBe('Task');
		await expect(page.getByRole('button', { name: 'Work type: Task, change work type' })).toBeVisible();
	});

	test('W5B-2 status menu ends with View workflow and, for admins, Add or edit statuses (row 59)', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: /^Status: To Do/ }).click();
		await expect(page.getByRole('menuitem', { name: 'View workflow' })).toHaveAttribute('href', `/s/${SPACE}/settings/workflow`);
		await page.getByRole('menuitem', { name: 'Add or edit statuses' }).click();
		await expect(page).toHaveURL(new RegExp(`/s/${SPACE}/settings/board#statuses$`));
	});

	test('W5B-3 choose an existing item as a sub-task (row 68)', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Add sub-task' }).click();
		await page.getByRole('button', { name: 'Choose existing' }).click();
		const pick = page.getByRole('combobox', { name: 'Choose an existing work item' });
		await expect(pick).toBeFocused();
		await pick.fill('onboarding');
		await page.getByRole('option', { name: /APP-22/ }).click();
		await expect(page.getByText('APP-22 is now a sub-task of APP-9')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-22')).parentId).toBe('I_9');
		await expect(page.getByRole('table', { name: 'Child work items' })).toContainText('APP-22');
	});

	test('W5B-4 assignee picker: search, Automatic (component lead), Unassigned (row 75)', async ({ page }) => {
		await openPage(page, 6); // component:auth, whose lead is riya-k; assigned to alex-dev
		const who = page.getByRole('combobox', { name: 'Add an assignee' });
		await who.click();
		await page.getByRole('option', { name: /Automatic.*@riya-k/ }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-6')).assignees.map((a: { login: string }) => a.login).sort()).toEqual(['alex-dev', 'riya-k']);
		await who.fill('sam');
		await who.press('ArrowDown');
		await who.press('Enter');
		await expect.poll(async () => (await mockItem(page, 'APP-6')).assignees.length).toBe(3);
		await who.click();
		await page.getByRole('option', { name: 'Unassigned' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-6')).assignees).toEqual([]);
		await expect(page.getByRole('complementary', { name: 'Details' }).getByText('Unassigned')).toBeVisible();
	});

	test('W5B-5 parent picker hides done items until Show done is ticked (row 77)', async ({ page }) => {
		await openPage(page, 22);
		const parent = page.getByRole('combobox', { name: 'Parent' });
		await parent.fill('Sign in with GitHub'); // APP-4 is done
		await expect(page.getByRole('option', { name: /APP-4/ })).toHaveCount(0);
		await page.getByRole('checkbox', { name: /Show done items/ }).check();
		await page.getByRole('option', { name: /APP-4/ }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-22')).parentId).toBe('I_4');
		await expect(page.getByTestId('parent-current')).toContainText('APP-4');
	});

	test('W5B-6 a duplicates link is a marker on both items and closes nothing (row 70)', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Add a link' }).click();
		await page.getByRole('menuitem', { name: 'Duplicates…' }).click();
		await page.getByRole('textbox', { name: 'Search by key or title' }).fill('APP-19');
		await page.getByRole('button', { name: /APP-19/ }).click();
		await expect(page.getByRole('heading', { name: 'duplicates', exact: true })).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).body).toContain('<!-- boardapp:rel duplicates I_19 APP-19 -->');
		await expect.poll(async () => (await mockItem(page, 'APP-19')).body).toContain('<!-- boardapp:rel is duplicated by I_9 APP-9 -->');
		expect((await mockItem(page, 'APP-9')).state).toBe('OPEN');
		expect((await mockItem(page, 'APP-19')).state).toBe('OPEN');
	});

	test('W5B-7 create a new item from the link form, linked with the chosen kind (row 71)', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('button', { name: 'Add a link' }).click();
		await page.getByRole('menuitem', { name: 'Is blocked by…' }).click();
		await page.getByRole('button', { name: 'Create new' }).click();
		// The full create dialog (polish, row 71), with the link filled in from the new item's side.
		const d = page.getByRole('dialog', { name: 'Create work item' });
		await expect(d.getByRole('list', { name: 'Links to add' })).toContainText('blocks');
		await expect(d.getByRole('list', { name: 'Links to add' })).toContainText('APP-9');
		await d.getByLabel('Summary (required)').fill('Ranking API');
		await d.getByLabel('Work type').selectOption('Task');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText(/^APP-\d+ created and linked$/)).toBeVisible();
		const key = (await page.getByText(/^APP-\d+ created and linked$/).textContent())!.match(/APP-\d+/)![0];
		const created = await mockItem(page, key);
		expect(created).toMatchObject({ title: 'Ranking API', type: 'Task' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).blockedBy).toContain(created.id);
		await expect(page.getByRole('heading', { name: 'is blocked by', exact: true })).toBeVisible();
	});

	test('W5B-8 History shows assignee and label changes with old and new values (row 90)', async ({ page }) => {
		await openPage(page, 7);
		await page.getByRole('combobox', { name: 'Add an assignee' }).fill('riya');
		await page.getByRole('option', { name: /Riya/ }).click();
		const labels = page.getByRole('textbox', { name: 'Add a label' });
		await labels.fill('ux');
		await labels.press('Enter');
		await expect.poll(async () => (await mockItem(page, 'APP-7')).labels.map((l: { name: string }) => l.name)).toContain('ux');
		await page.getByRole('tab', { name: 'History' }).click();
		const rows = page.getByTestId('history-row');
		await expect(rows.filter({ hasText: 'alex-dev changed Assignee from None to riya-k' })).toHaveCount(1);
		await expect(rows.filter({ hasText: 'alex-dev changed Labels from None to ux' })).toHaveCount(1);
		// Seeded history from before: a renamed summary (old and new title) and the status change.
		await expect(rows.filter({ hasText: 'changed Summary from Token expiry loop to Redirect loop after the token expires' })).toHaveCount(1);
		await expect(page.getByText('created this item')).toBeVisible();
	});

	test('W5G-H1 History shows Project field changes made in the app, with a note about github.com', async ({ page }) => {
		await openPage(page, 7); // Highest priority, 3 points, APP Sprint 1
		await page.getByRole('combobox', { name: /^Priority/ }).selectOption({ label: 'Low' });
		await expect.poll(async () => (await mockItem(page, 'APP-7')).priorityId).not.toBe(null);
		const points = page.getByRole('spinbutton', { name: /^Story points/ });
		await points.fill('8');
		await points.press('Tab');
		await expect.poll(async () => (await mockItem(page, 'APP-7')).points).toBe(8);
		await page.getByRole('combobox', { name: /^Sprint/ }).selectOption({ label: 'APP Sprint 2' });
		await page.getByRole('button', { name: /^Original estimate: none/ }).click();
		const est = page.getByRole('textbox', { name: 'Original estimate' });
		await est.fill('2d');
		await est.press('Enter');
		await expect(page.getByTestId('time-remaining')).toHaveText('2d remaining');

		await page.getByRole('tab', { name: 'History' }).click();
		const rows = page.getByTestId('history-row');
		await expect(rows.filter({ hasText: 'changed Priority from Highest to Low' })).toHaveCount(1);
		await expect(rows.filter({ hasText: 'changed Story points from 3 to 8' })).toHaveCount(1);
		await expect(rows.filter({ hasText: 'changed Sprint from APP Sprint 1 to APP Sprint 2' })).toHaveCount(1);
		await expect(rows.filter({ hasText: 'changed Original estimate from None to 2d' })).toHaveCount(1);
		await expect(page.getByTestId('history-note')).toContainText('Field changes made directly on github.com, other than status, are not recorded.');
	});

	test('W5B-9 Activity order: oldest first, saved per person (row 89)', async ({ page }) => {
		await openPage(page, 7);
		const ids = () => page.getByTestId('activity-list').locator('li[id^="comment-"]').evaluateAll((els) => els.map((e) => e.id));
		await expect.poll(ids).toEqual(['comment-C_2', 'comment-C_1']);
		await page.getByRole('button', { name: 'Newest first. Show oldest first' }).click();
		await expect.poll(ids).toEqual(['comment-C_1', 'comment-C_2']);
		await page.reload();
		await expect(page.getByRole('button', { name: 'Oldest first. Show newest first' })).toBeVisible();
		await expect.poll(ids).toEqual(['comment-C_1', 'comment-C_2']);
	});

	test('W5B-10 reply quotes the comment, mentions its author and shows indented; starters and mention chips (rows 92 to 94)', async ({ page }) => {
		await openPage(page, 7);
		await page.getByRole('button', { name: 'Reply to sam-ortiz' }).click();
		const box = page.getByRole('textbox', { name: 'Reply to sam-ortiz' });
		await expect(box).toHaveValue('@sam-ortiz ');
		await box.press('End');
		await box.pressSequentially('on it');
		await page.getByTestId('reply-box').getByRole('button', { name: 'Reply' }).click();
		const replies = page.getByRole('list', { name: 'Replies to sam-ortiz' });
		await expect(replies.getByText('@sam-ortiz on it')).toBeVisible();
		await expect(replies.locator('blockquote')).toContainText('I can reproduce this on the staging build.');
		const saved = (await mockComments(page, 'I_7')).at(-1)!;
		expect(saved.body).toBe('<!-- boardapp:reply C_1 -->\n> I can reproduce this on the staging build.\n\n@sam-ortiz on it');

		// Starters fill the empty box; the mention chip suggests the assignee (the reporter is me).
		const nc = page.getByRole('textbox', { name: 'New comment' });
		await page.getByRole('button', { name: 'Start with: Looks good to me.' }).click();
		await expect(nc).toHaveValue('Looks good to me.');
		await expect(page.getByRole('button', { name: /^Start with:/ })).toHaveCount(0);
		await page.getByRole('button', { name: 'Mention sam-ortiz' }).click();
		await expect(nc).toHaveValue('@sam-ortiz Looks good to me.');
		await expect(page.getByRole('button', { name: 'Mention sam-ortiz' })).toHaveCount(0);
	});

	test('W5B-11 clone dialog: new summary, sub-tasks, sprint left out (row 190)', async ({ page }) => {
		await openPage(page, 12);
		await more(page, 'Clone…');
		const dlg = page.getByRole('dialog', { name: 'Clone APP-12' });
		await expect(dlg.getByRole('textbox', { name: 'Summary' })).toHaveValue('Quick filters on the board (copy)');
		await dlg.getByRole('textbox', { name: 'Summary' }).fill('Quick filters, take two');
		await dlg.getByRole('checkbox', { name: 'Sub-tasks (3)' }).check();
		await dlg.getByRole('checkbox', { name: /^Sprint/ }).uncheck();
		await expect(dlg.getByRole('checkbox', { name: 'Comments (0)' })).toBeDisabled();
		await dlg.getByRole('button', { name: 'Clone' }).click();
		await expect(page.getByText(/^Cloned as APP-\d+/)).toBeVisible();
		const key = (await page.getByText(/^Cloned as APP-\d+/).textContent())!.match(/APP-\d+/)![0];
		const copy = await mockItem(page, key);
		expect(copy).toMatchObject({ title: 'Quick filters, take two', sprintId: null, type: 'Task' });
		const kids = await page.evaluate((id) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: { parentId: string | null; title: string }[] }> } }).__mock;
			return m.spaces.get('sp_app')!.items.filter((x) => x.parentId === id).map((x) => x.title).sort();
		}, copy.id);
		expect(kids).toEqual(['Assignee avatar row', 'Filter menu by type and label', 'Keep filters in the URL']);
	});

	test('W5B-12 move one item to another space with its status mapped (row 191)', async ({ page }) => {
		await openPage(page, 9);
		await page.evaluate(() => {
			const m = (window as unknown as { __mock: { routes: Record<string, (i: unknown) => unknown> } }).__mock;
			m.routes['POST /spaces']!({ params: {}, query: {}, body: { key: 'OPS', name: 'Ops', owner: 'acme', repoIds: ['R_web', 'R_docs'], template: 'kanban', spaceId: 'sp_ops' } });
		});
		await more(page, 'Move to another space…');
		const dlg = page.getByRole('dialog', { name: 'Move APP-9 to another space' });
		await dlg.getByRole('combobox', { name: 'Space' }).selectOption({ label: 'Ops (OPS)' });
		await expect(dlg.getByRole('combobox', { name: 'Repository' }).locator('option')).toHaveText(['acme/web']);
		// Same status name in the target: kept.
		await expect(dlg.getByRole('combobox', { name: 'Status in OPS' })).toHaveValue('st_todo');
		await expect(dlg.getByRole('combobox', { name: 'Work type in OPS' })).toHaveValue('Story');
		await dlg.getByRole('combobox', { name: 'Status in OPS' }).selectOption({ label: 'In Review' });
		await dlg.getByRole('button', { name: 'Move' }).click();
		await confirmDialog(page, 'Move APP-9 to Ops?').getByRole('button', { name: 'Move item' }).click();
		await expect(page.getByText('APP-9 moved to OPS')).toBeVisible();
		const moved = await page.evaluate(() => {
			const m = (window as unknown as { __mock: { st(s: string): { items: { key: string; title: string; statusId: string }[] } } }).__mock;
			return m.st('sp_ops').items.map((i) => ({ key: i.key, title: i.title, statusId: i.statusId }));
		});
		expect(moved).toEqual([{ key: 'OPS-web-1', title: 'Rank items in the backlog', statusId: 'st_review' }]);
		expect(await mockItem(page, 'APP-9')).toBeNull();
	});

	test('W5B-13 delete all attachments, behind a confirmation (row 192)', async ({ page }) => {
		await openPage(page, 12);
		await page.getByTestId('attach-input').setInputFiles([
			{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('one') },
			{ name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('two') }
		]);
		const list = page.getByTestId('attachment-list');
		await expect(list).toContainText('(2)');
		await list.getByRole('button', { name: 'Delete all attachments' }).click();
		const confirm = confirmDialog(page, 'Delete all 2 attachments?');
		await confirm.getByRole('button', { name: 'Cancel' }).click();
		await expect(list).toContainText('(2)');
		await list.getByRole('button', { name: 'Delete all attachments' }).click();
		await confirmDialog(page, 'Delete all 2 attachments?').getByRole('button', { name: 'Delete all' }).click();
		await expect(page.getByText('2 attachments deleted')).toBeVisible();
		await expect(list.getByRole('button', { name: 'Delete all attachments' })).toHaveCount(0);
	});

	test('W5B-14 delete needs the word delete typed; Archive instead archives (row 194)', async ({ page }) => {
		await openPage(page, 22);
		await more(page, 'Delete');
		let dlg = page.getByRole('dialog', { name: 'Delete APP-22?' });
		await dlg.getByRole('button', { name: 'Archive instead' }).click();
		await expect(page.getByText('APP-22 archived')).toBeVisible();
		expect((await mockItem(page, 'APP-22')).archived).toBe(true);

		await openPage(page, 21);
		await more(page, 'Delete');
		dlg = page.getByRole('dialog', { name: 'Delete APP-21?' });
		const del = dlg.getByRole('button', { name: 'Delete', exact: true });
		await expect(del).toBeDisabled();
		await dlg.getByRole('textbox', { name: /Type delete to confirm/ }).fill('dele');
		await expect(del).toBeDisabled();
		await dlg.getByRole('textbox', { name: /Type delete to confirm/ }).fill('delete');
		await del.click();
		await expect(page.getByText('APP-21 deleted')).toBeVisible();
		await expect.poll(() => mockItem(page, 'APP-21')).toBeNull();
	});

	test('W5B-15 print and export as Markdown, CSV and JSON (row 66)', async ({ page }) => {
		await page.addInitScript(() => {
			(window as unknown as { __prints: string[] }).__prints = [];
			window.print = () => void (window as unknown as { __prints: string[] }).__prints.push(document.documentElement.dataset.print ?? '');
		});
		await openPage(page, 7);
		await page.getByRole('button', { name: 'Print or export' }).click();
		await page.getByRole('menuitem', { name: 'Print' }).click();
		expect(await page.evaluate(() => (window as unknown as { __prints: string[] }).__prints)).toEqual(['item']);

		for (const [label, ext, text] of [
			['Export as Markdown', 'md', '# APP-7: Redirect loop after the token expires'],
			['Export as CSV', 'csv', 'Key,Summary,Work type,Status'],
			['Export as JSON', 'json', '"Key": "APP-7"']
		] as const) {
			await page.getByRole('button', { name: 'Print or export' }).click();
			const dl = page.waitForEvent('download');
			await page.getByRole('menuitem', { name: label }).click();
			const file = await dl;
			expect(file.suggestedFilename()).toBe(`APP-7.${ext}`);
			const body = await (await file.createReadStream()).toArray();
			expect(Buffer.concat(body).toString('utf8')).toContain(text);
		}
	});

	test('W5B-16 the side panel resizes by keyboard and remembers its width (row 55)', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p).toBeVisible();
		const before = (await p.boundingBox())!.width;
		const handle = p.getByRole('separator', { name: 'Resize the panel' });
		await handle.focus();
		await handle.press('ArrowLeft');
		await handle.press('Shift+ArrowLeft');
		await expect.poll(async () => Math.round((await p.boundingBox())!.width)).toBe(Math.round(before) + 80);
		await page.reload();
		await card(page, 'APP-7').click();
		await expect.poll(async () => Math.round((await panel(page, 'APP-7').boundingBox())!.width)).toBe(Math.round(before) + 80);
		// Drag the edge to make it narrower.
		const h = (await panel(page, 'APP-7').getByRole('separator', { name: 'Resize the panel' }).boundingBox())!;
		await page.mouse.move(h.x + h.width / 2, h.y + 200);
		await page.mouse.down();
		await page.mouse.move(h.x + h.width / 2 + 100, h.y + 200, { steps: 5 });
		await page.mouse.up();
		await expect.poll(async () => Math.abs((await panel(page, 'APP-7').boundingBox())!.width - (before - 20))).toBeLessThanOrEqual(2);
	});
});
