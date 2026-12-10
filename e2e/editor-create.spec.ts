// Wave 5 batch C: the Markdown editor's toolbar, shortcuts, text style and insert menus, and the create dialog's
// space picker, view modes (full, compact, floating), hidden fields and linked items.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBoard, mockItem, seedWith, card, panel } from './fixtures';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Create work item' });

async function openCreate(page: Page) {
	await gotoBoard(page);
	await page.keyboard.press('c');
	const d = dialog(page);
	await expect(d).toBeVisible();
	return d;
}

/** Type text in a textarea, then select `part` of it. */
async function typeAndSelect(ta: Locator, text: string, part?: string) {
	await ta.fill(text);
	await ta.evaluate(
		(el, [t, p]) => {
			const a = el as HTMLTextAreaElement;
			a.focus();
			const i = p ? t!.indexOf(p) : t!.length;
			a.setSelectionRange(i, p ? i + p.length : i);
		},
		[text, part ?? '']
	);
}

test.describe('W5-C editor', () => {
	test('W5C-E1 toolbar buttons and shortcuts write Markdown; undo restores', async ({ page }) => {
		const d = await openCreate(page);
		const ta = d.getByRole('textbox', { name: 'Description' });
		const bar = d.getByRole('toolbar', { name: 'Formatting' });

		await typeAndSelect(ta, 'hello world', 'world');
		await bar.getByRole('button', { name: 'Bold' }).click();
		await expect(ta).toHaveValue('hello **world**');
		await bar.getByRole('button', { name: 'Undo' }).click();
		await expect(ta).toHaveValue('hello world');
		await bar.getByRole('button', { name: 'Redo' }).click();
		await expect(ta).toHaveValue('hello **world**');

		await typeAndSelect(ta, 'make it slanted', 'slanted');
		await page.keyboard.press('ControlOrMeta+i');
		await expect(ta).toHaveValue('make it _slanted_');

		// Ctrl/Cmd+K makes a link (and does not open the command palette).
		await typeAndSelect(ta, 'see docs', 'docs');
		await page.keyboard.press('ControlOrMeta+k');
		await expect(ta).toHaveValue('see [docs](url)');
		await expect(page.getByRole('dialog', { name: /command/i })).toHaveCount(0);
		await page.keyboard.type('https://example.com');
		await expect(ta).toHaveValue('see [docs](https://example.com)');

		// Lists with Shift+7 / Shift+8, headings with Alt+1..6 and back to normal with Alt+0.
		await typeAndSelect(ta, 'one\ntwo', 'one\ntwo');
		await page.keyboard.press('ControlOrMeta+Shift+Digit8');
		await expect(ta).toHaveValue('- one\n- two');
		await page.keyboard.press('ControlOrMeta+Shift+Digit7');
		await expect(ta).toHaveValue('1. one\n2. two');
		await typeAndSelect(ta, 'Title');
		await page.keyboard.press('ControlOrMeta+Alt+Digit2');
		await expect(ta).toHaveValue('## Title');
		await page.keyboard.press('ControlOrMeta+Alt+Digit0');
		await expect(ta).toHaveValue('Title');

		// The text style menu shows the current style and sets another.
		await bar.getByRole('button', { name: 'Text styles' }).click();
		await page.getByRole('menuitemradio', { name: /Heading 3/ }).click();
		await expect(ta).toHaveValue('### Title');
		await expect(bar.getByRole('button', { name: 'Text styles' })).toContainText('Heading 3');

		// Task list button and strikethrough from the More menu.
		await typeAndSelect(ta, 'buy milk', 'milk');
		await bar.getByRole('button', { name: 'More formatting' }).click();
		await expect(page.getByRole('menu')).toContainText('Text colour is not available');
		await page.getByRole('menuitem', { name: /Strikethrough/ }).click();
		await expect(ta).toHaveValue('buy ~~milk~~');
		await bar.getByRole('button', { name: 'Task list' }).click();
		await expect(ta).toHaveValue('- [ ] buy ~~milk~~');

		// Escape closes an open menu, not the dialog.
		await bar.getByRole('button', { name: 'Insert' }).click();
		await expect(page.getByRole('menuitem', { name: 'Table' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menuitem', { name: 'Table' })).toHaveCount(0);
		await expect(d).toBeVisible();
	});

	test('W5C-E2 insert menu adds a table, a collapsible section, a panel, a decision, a work item and an emoji', async ({ page }) => {
		const d = await openCreate(page);
		const ta = d.getByRole('textbox', { name: 'Description' });
		const bar = d.getByRole('toolbar', { name: 'Formatting' });
		const insert = async (name: string | RegExp) => {
			await bar.getByRole('button', { name: 'Insert' }).click();
			await page.getByRole('menuitem', { name }).click();
		};

		await typeAndSelect(ta, 'Intro');
		await insert('Table');
		await expect(ta).toHaveValue('Intro\n\n| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n|     |     |     |\n|     |     |     |\n');
		// The first header is selected, so typing replaces it.
		await page.keyboard.type('Name');
		await expect(ta).toHaveValue(/^Intro\n\n\| Name \| Header 2/);

		await typeAndSelect(ta, 'long log', 'long log');
		await insert('Collapsible section');
		await expect(ta).toHaveValue('<details>\n<summary>Details</summary>\n\nlong log\n\n</details>\n');

		await typeAndSelect(ta, '');
		await insert('Warning panel');
		await page.keyboard.type('Careful');
		await expect(ta).toHaveValue('> [!WARNING]\n> Careful\n');

		await typeAndSelect(ta, '');
		await insert('Decision');
		await expect(ta).toHaveValue('> **Decision:** \n');

		await typeAndSelect(ta, '');
		await insert('Divider');
		await expect(ta).toHaveValue('---\n');

		await typeAndSelect(ta, 'See ');
		await insert('Work item…');
		const find = d.getByRole('textbox', { name: 'Find a work item by key or title' });
		await expect(find).toBeFocused();
		await find.fill('APP-7');
		await d.getByRole('list', { name: 'Work items' }).getByRole('button', { name: /APP-7/ }).click();
		await expect(ta).toHaveValue('See APP-7');

		await bar.getByRole('button', { name: 'Emoji' }).click();
		await d.getByRole('textbox', { name: 'Search emoji' }).fill('rock');
		await page.keyboard.press('Enter');
		await expect(ta).toHaveValue('See APP-7🚀');

		// The toolbar is one tab stop; arrow keys move along it.
		await bar.getByRole('button', { name: 'Bold' }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(bar.getByRole('button', { name: 'Italic' })).toBeFocused();
	});

	test('W5C-E3 the item view description editor has the toolbar too', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await p.getByRole('button', { name: /When the GitHub token expires/ }).click();
		const ta = p.getByRole('textbox', { name: 'Description' });
		await typeAndSelect(ta, 'Important note', 'Important');
		await page.keyboard.press('ControlOrMeta+b');
		await expect(ta).toHaveValue('**Important** note');
		await p.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(p.locator('strong', { hasText: 'Important' })).toBeVisible();
		expect((await mockItem(page, 'APP-7')).body).toBe('**Important** note');
	});
});

test.describe('W5-C create dialog', () => {
	test('W5C-C1 the space picker lists recent spaces above all spaces and searches', async ({ page }) => {
		await seedWith(
			page,
			`m.routes['POST /spaces']({ params: {}, query: {}, body: { key: 'OPS', name: 'Ops', owner: 'acme', repoIds: ['R_web'], template: 'kanban', spaceId: 'sp_ops' } });
			 m.routes['POST /spaces']({ params: {}, query: {}, body: { key: 'WEB', name: 'Website', owner: 'acme', repoIds: ['R_docs'], template: 'kanban', spaceId: 'sp_web' } });`
		);
		await page.addInitScript(() => {
			try {
				localStorage.setItem('boardapp:recent-items', JSON.stringify([{ key: 'OPS-1', spaceKey: 'OPS', href: '/browse/OPS-1', at: new Date().toISOString() }]));
			} catch {
				/* ignore */
			}
		});
		const d = await openCreate(page);
		const picker = d.getByRole('combobox', { name: 'Space' });
		await expect(picker).toHaveValue(/\(APP\)$/);
		await picker.click();
		const list = d.getByRole('listbox', { name: 'Spaces' });
		await expect(list.getByRole('group', { name: 'Recent spaces' }).getByRole('option')).toHaveText([/Ops/, /APP/]);
		await expect(list.getByRole('group', { name: 'All spaces' }).getByRole('option')).toHaveText([/Website/]);
		await picker.fill('web');
		await expect(list.getByRole('option')).toHaveText([/Website/]);
		await page.keyboard.press('Enter');
		await expect(picker).toHaveValue('Website (WEB)');
		await expect(d).toBeVisible();
		// Arrow keys and Enter pick from the list; Escape closes the list but not the dialog.
		await picker.focus();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Escape');
		await expect(list).toHaveCount(0);
		await expect(d).toBeVisible();
	});

	test('W5C-C2 compact view shows the short form, remembers itself, and shows more fields on request', async ({ page }) => {
		const d = await openCreate(page);
		await d.getByRole('button', { name: 'Create dialog options' }).click();
		await page.getByRole('menuitemradio', { name: /Compact view/ }).click();
		await expect(d.getByLabel('Assignee')).toHaveCount(0);
		await expect(d.getByRole('textbox', { name: 'Description' })).toBeVisible();
		await d.getByRole('button', { name: 'Show more fields' }).click();
		await expect(d.getByLabel('Assignee')).toBeVisible();
		await page.keyboard.press('Escape');
		await page.reload();
		await expect(card(page, 'APP-7')).toBeVisible();
		await page.keyboard.press('c');
		await expect(dialog(page)).toBeVisible();
		await expect(dialog(page).getByLabel('Assignee')).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('boardapp:create-view'))).toBe('compact');
		// Create works from the compact view.
		await dialog(page).getByLabel('Summary (required)').fill('Compact task');
		await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('APP-26 created')).toBeVisible();
	});

	test('W5C-C3 floating view docks a non-modal panel and still creates', async ({ page }) => {
		const d = await openCreate(page);
		await d.getByRole('button', { name: 'Create dialog options' }).click();
		await page.getByRole('menuitemradio', { name: /Floating view/ }).click();
		const f = dialog(page);
		await expect(f).toHaveAttribute('aria-modal', 'false');
		await expect(f).toHaveAttribute('data-view', 'floating');
		// The board behind stays usable: a card can be clicked while the panel is open.
		await card(page, 'APP-7').click();
		await expect(panel(page, 'APP-7')).toBeVisible();
		await f.getByLabel('Summary (required)').fill('Floating task');
		await f.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('APP-26 created')).toBeVisible();
		await expect(f).toBeHidden();
		await page.reload();
		await expect(card(page, 'APP-7')).toBeVisible();
		await page.keyboard.press('c');
		await expect(dialog(page)).toHaveAttribute('data-view', 'floating');
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();
	});

	test('W5C-C4 a linked item chosen in the dialog is linked after create', async ({ page }) => {
		const d = await openCreate(page);
		const target = await mockItem(page, 'APP-7');
		await d.getByLabel('Summary (required)').fill('Blocked by the token bug');
		await d.getByLabel('Link type').selectOption({ label: 'is blocked by' });
		await d.getByLabel('Item to link').selectOption({ label: `APP-7 ${target.title}` });
		await d.getByRole('button', { name: 'Add link' }).click();
		await expect(d.getByRole('list', { name: 'Links to add' })).toContainText('is blocked by APP-7');
		await d.getByLabel('Link type').selectOption({ label: 'relates to' });
		await d.getByLabel('Item to link').selectOption({ index: 2 });
		await d.getByRole('button', { name: 'Add link' }).click();
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText('APP-26 created')).toBeVisible();
		await expect.poll(async () => (await mockItem(page, 'APP-26'))?.blockedBy).toEqual([target.id]);
		await expect.poll(async () => (await mockItem(page, 'APP-26'))?.related?.length).toBe(1);
	});

	test('W5C-C5 hidden fields are remembered and the options link to field layout settings', async ({ page }) => {
		const d = await openCreate(page);
		await d.getByRole('button', { name: 'Create dialog options' }).click();
		await expect(page.getByRole('menuitem', { name: 'Field layout settings' })).toHaveAttribute('href', '/s/APP/settings/fields');
		await page.getByRole('menuitem', { name: 'Hide fields I do not use…' }).click();
		const chooser = d.getByRole('group', { name: 'Fields to show' });
		await chooser.getByLabel('Due date').uncheck();
		await chooser.getByLabel('Components').uncheck();
		await chooser.getByRole('button', { name: 'Done' }).click();
		await expect(d.getByLabel('Due date')).toHaveCount(0);
		await expect(d.getByLabel('Components')).toHaveCount(0);
		await expect(d.getByLabel('Priority')).toBeVisible();
		await page.keyboard.press('Escape');
		await page.reload();
		await expect(card(page, 'APP-7')).toBeVisible();
		await page.keyboard.press('c');
		const d2 = dialog(page);
		await expect(d2).toBeVisible();
		await expect(d2.getByLabel('Due date')).toHaveCount(0);
		await d2.getByRole('button', { name: 'Show more fields' }).click();
		await expect(d2.getByLabel('Due date')).toBeVisible();
	});

	test('W5C-C6 at phone width the dialog and the editor toolbar fit without sideways scrolling', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await gotoBoard(page);
		await page.keyboard.press('c');
		const d = dialog(page);
		await expect(d.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
		await expect(d.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Redo' })).toBeInViewport();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
		const box = await d.boundingBox();
		expect(box!.x + box!.width).toBeLessThanOrEqual(375);
	});
});
