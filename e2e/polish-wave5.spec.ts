// Wave 5 polish (replica/wave5/polish.md): item panel and item dialog motion, create a linked item in the full
// create dialog, required fields in the create dialog, picked card covers without the automatic option, bulk move
// with status and work type mapping, and list group folds remembered per person.
import type { Page } from '@playwright/test';
import { card, expect, gotoBoard, mockConfig, mockItem, panel, SPACE, seedWith, test } from './fixtures';

const createDialog = (page: Page) => page.getByRole('dialog', { name: 'Create work item' });

/** Resolves, one frame after the first element matching `sel` appears, with the animations running on it. */
async function animationsOnAppear(page: Page, sel: string) {
	await page.evaluate((s) => {
		(window as unknown as { __appear: Promise<number> }).__appear = new Promise((resolve) => {
			const done = (el: Element) => requestAnimationFrame(() => resolve(el.getAnimations().length));
			const now = document.querySelector(s);
			if (now) return done(now);
			const mo = new MutationObserver(() => {
				const el = document.querySelector(s);
				if (!el) return;
				mo.disconnect();
				done(el);
			});
			mo.observe(document.body, { childList: true, subtree: true, attributes: true });
		});
	}, sel);
	return () => page.evaluate(() => (window as unknown as { __appear: Promise<number> }).__appear);
}

test.describe('item panel motion', () => {
	test('PW-1 the side panel slides in on a click and is gone for input at once when it closes', async ({ page }) => {
		await gotoBoard(page);
		const appear = await animationsOnAppear(page, 'aside[data-layout="panel"]');
		await card(page, 'APP-7').click();
		expect(await appear()).toBeGreaterThan(0);
		const p = panel(page, 'APP-7');
		await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();

		// Closing: the panel at once loses its name and test id and is inert while it slides out, then leaves.
		const state = await page.evaluate(async () => {
			const aside = document.querySelector('aside[data-layout="panel"]') as HTMLElement;
			aside.querySelector<HTMLElement>('button[aria-label="Close"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			aside.querySelector<HTMLElement>('button[aria-label="Close"]')!.click();
			for (let i = 0; i < 60 && aside.dataset.testid; i++) await new Promise((r) => requestAnimationFrame(r));
			return { named: !!aside.dataset.testid, inert: aside.inert, hidden: aside.getAttribute('aria-hidden'), sliding: aside.getAnimations().length };
		});
		expect(state).toEqual({ named: false, inert: true, hidden: 'true', sliding: 1 });
		await expect(page.getByTestId('item-panel')).toHaveCount(0);
		await expect(page.locator('aside[data-layout="panel"]')).toHaveCount(0);
		await expect(page).not.toHaveURL(/item=/);
	});

	test('PW-2 opening another item in the open panel fades the new content in', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		await expect(panel(page, 'APP-7').getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await page.evaluate(() => {
			(window as unknown as { __fade: Promise<number> }).__fade = new Promise((resolve) => {
				const aside = document.querySelector('aside[data-layout="panel"]')!;
				const mo = new MutationObserver(() => {
					if (aside.getAttribute('aria-label') !== 'APP-9 details') return;
					mo.disconnect();
					requestAnimationFrame(() => resolve([...aside.children].reduce((n, el) => n + el.getAnimations().length, 0)));
				});
				mo.observe(aside, { attributes: true });
			});
		});
		// The panel covers part of the board: press the card the way a person does, without aiming at a point.
		await card(page, 'APP-9').dispatchEvent('pointerdown');
		await card(page, 'APP-9').dispatchEvent('click');
		expect(await page.evaluate(() => (window as unknown as { __fade: Promise<number> }).__fade)).toBeGreaterThan(0);
		await expect(panel(page, 'APP-9')).toBeVisible();
		// Only one panel, and no second copy of the item view.
		await expect(page.getByTestId('item-panel')).toHaveCount(1);
		await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1);
	});

	test('PW-3 the centered dialog fades its backdrop and scales in', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await p.getByRole('button', { name: 'Item layout' }).click();
		await page.getByRole('menuitemradio', { name: 'Centered dialog' }).click();
		const d = page.getByRole('dialog', { name: 'APP-7 details' });
		await expect(d).toBeVisible();
		// Switching layouts swaps at once: no panel sliding out behind the dialog.
		await expect(page.locator('aside[data-layout="panel"]')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(d).toHaveCount(0);

		const backdrop = await animationsOnAppear(page, '[data-testid="item-backdrop"]');
		await card(page, 'APP-9').click();
		expect(await backdrop()).toBeGreaterThan(0);
		const box = page.getByRole('dialog', { name: 'APP-9 details' });
		await expect(box).toBeVisible();
		expect(await box.evaluate((el) => getComputedStyle(el).animationName)).toBe('ba-modal-in');
		// Escape closes it at once.
		await page.keyboard.press('Escape');
		await expect(box).toHaveCount(0);
		await expect(page.getByTestId('item-backdrop')).toHaveCount(0);
	});

	test('PW-4 with reduced motion the panel opens and closes with nothing animating', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await gotoBoard(page);
		const appear = await animationsOnAppear(page, 'aside[data-layout="panel"]');
		await card(page, 'APP-7').click();
		expect(await appear()).toBe(0);
		await expect(panel(page, 'APP-7').getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		// Closing: the panel leaves without sliding out.
		const sliding = await page.evaluate(async () => {
			const aside = document.querySelector('aside[data-layout="panel"]') as HTMLElement;
			aside.querySelector<HTMLElement>('button[aria-label="Close"]')!.click();
			for (let i = 0; i < 60 && document.contains(aside) && aside.dataset.testid; i++) await new Promise((r) => requestAnimationFrame(r));
			return document.contains(aside) ? aside.getAnimations().length : 0;
		});
		expect(sliding).toBe(0);
		await expect(page.locator('aside[data-layout="panel"]')).toHaveCount(0);
	});
});

test.describe('create dialog', () => {
	test('PW-5 required fields of the work type are marked, listed next to the fields, and block the create', async ({ page }) => {
		await seedWith(page, `const s = m.spaces.get('sp_app'); s.config.fieldLayouts = { Task: { order: [], hidden: [], required: ['due', 'labels'] } };`);
		await gotoBoard(page);
		const before = await page.evaluate(() => (window as unknown as { __mock: { spaces: Map<string, { items: unknown[] }> } }).__mock.spaces.get('sp_app')!.items.length);
		await page.keyboard.press('c');
		const d = createDialog(page);
		await d.getByLabel('Work type').selectOption('Task');
		await d.getByLabel('Summary (required)').fill('Needs a due date');
		await expect(d.locator('label[for="cf-due"]')).toContainText('*');
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d.getByTestId('create-missing')).toContainText('Labels and Due date are required for Task items');
		await expect(d.getByTestId('missing-due')).toHaveText('Due date is required.');
		await expect(d.getByTestId('missing-labels')).toHaveText('Labels is required.');
		await expect(d.getByLabel(/^Due date/)).toHaveAttribute('aria-invalid', 'true');
		// Focus goes to the first missing field in the form's order (Labels comes before Due date).
		await expect(d.locator('[data-required-field="labels"]')).toBeFocused();
		// Nothing was sent.
		expect(await page.evaluate(() => (window as unknown as { __mock: { spaces: Map<string, { items: unknown[] }> } }).__mock.spaces.get('sp_app')!.items.length)).toBe(before);

		// Filling one clears its note at once; filling both creates the item.
		await d.getByLabel(/^Due date/).fill('2026-12-24');
		await expect(d.getByTestId('missing-due')).toHaveCount(0);
		await expect(d.getByTestId('missing-labels')).toBeVisible();
		const labels = d.getByRole('textbox', { name: 'Add a label' });
		await labels.fill('frontend');
		await labels.press('Enter');
		await expect(d.getByTestId('create-missing')).toHaveCount(0);
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(d).toBeHidden();
		const made = await mockItem(page, 'APP-26');
		expect(made).toMatchObject({ title: 'Needs a due date', dueDate: '2026-12-24' });
	});

	test('PW-6 Create new in the link form opens the full dialog with the link filled in from the new side', async ({ page }) => {
		await page.goto(`/s/${SPACE}/item/9`);
		await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await page.getByRole('button', { name: 'Add a link' }).click();
		await page.getByRole('menuitem', { name: 'Is blocked by…' }).click();
		await page.getByRole('button', { name: 'Create new' }).click();
		const d = createDialog(page);
		await expect(d.getByRole('list', { name: 'Links to add' }).getByRole('listitem')).toHaveText([/blocks\s*APP-9/]);
		// The full dialog: every field is there, not a small inline form.
		await expect(d.getByLabel('Assignee')).toBeVisible();
		await d.getByLabel('Summary (required)').fill('Unblock the ranking');
		await d.getByLabel('Priority').selectOption({ label: 'High' });
		await d.getByRole('button', { name: 'Create', exact: true }).click();
		await expect(page.getByText(/^APP-\d+ created and linked$/)).toBeVisible();
		const created = await mockItem(page, 'APP-26');
		expect(created).toMatchObject({ title: 'Unblock the ranking', priorityId: expect.any(String) });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).blockedBy).toContain(created.id);
	});
});

test('PW-7 a picked cover shows on the board while the automatic Card covers option is off', async ({ page }) => {
	// The pick lives in the space settings; an old body marker on another item is ignored.
	await seedWith(
		page,
		`const s = m.spaces.get('sp_app'); const it = s.items.find((x) => x.key === 'APP-9'); s.config.covers = { [it.id]: 'ocean' }; const old = s.items.find((x) => x.key === 'APP-7'); old.body = (old.body || '') + '\\n\\n<!-- boardapp:cover color red -->';`
	);
	await page.goto(`/s/${SPACE}/settings/board`);
	await expect(page.getByTestId('opt-card-covers')).not.toBeChecked();
	await expect(page.getByText(/Covers people pick from a card's menu always show/)).toBeVisible();
	await gotoBoard(page);
	const cover = card(page, 'APP-9').locator('..').getByTestId('card-cover-color');
	await expect(cover).toHaveAttribute('data-cover', 'ocean');
	// Cards without a pick show no cover, and no attachment reads were needed for the picked colour.
	await expect(page.getByTestId('card-cover')).toHaveCount(0);
	await expect(page.getByTestId('card-cover-color')).toHaveCount(1);
});

test('PW-10 a writer (not an admin) picks a cover; it is saved in the space settings', async ({ page }) => {
	await seedWith(page, `m.spaces.get('sp_app').permission = 'write';`);
	await gotoBoard(page);
	await card(page, 'APP-9').hover();
	await page.getByRole('button', { name: 'Actions for APP-9' }).click();
	await page.getByRole('menu', { name: 'APP-9 actions' }).getByRole('menuitem', { name: 'Cover' }).click();
	const d = page.getByRole('dialog', { name: 'Cover of APP-9' });
	await d.getByRole('button', { name: 'Meadow gradient' }).click();
	await expect(page.getByText('Cover set')).toBeVisible();
	const cover = card(page, 'APP-9').locator('..').getByTestId('card-cover-color');
	await expect(cover).toHaveAttribute('data-cover', 'meadow');
	const iid = (await mockItem(page, 'APP-9')).id as string;
	expect((await mockConfig(page)).config.covers).toEqual({ [iid]: 'meadow' });
	// Still there after a reload: the board reads covers with the space.
	await page.reload();
	await expect(cover).toHaveAttribute('data-cover', 'meadow');
});

test('PW-8 bulk move to another space maps each status, and the person can change the mapping', async ({ page }) => {
	await page.goto(`/s/${SPACE}/list`);
	await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
	await page.evaluate(() => {
		const m = (window as unknown as { __mock: { routes: Record<string, (i: unknown) => unknown>; spaces: Map<string, { statuses: { id: string; name: string }[] }> } }).__mock;
		m.routes['POST /spaces']!({ params: {}, query: {}, body: { key: 'OPS', name: 'Ops', owner: 'acme', repoIds: ['R_web', 'R_docs'], template: 'kanban', spaceId: 'sp_ops' } });
		// OPS calls its testing column QA: Ready for Testing has no same-named status there.
		m.spaces.get('sp_ops')!.statuses.find((s) => s.id === 'st_test')!.name = 'QA';
	});
	const [a7, a10] = await Promise.all([mockItem(page, 'APP-7'), mockItem(page, 'APP-10')]);
	expect([a7.statusId, a10.statusId]).toEqual(['st_todo', 'st_test']);
	await page.getByRole('checkbox', { name: 'Select APP-7', exact: true }).check();
	await page.getByRole('checkbox', { name: 'Select APP-10', exact: true }).check();
	await page.getByRole('button', { name: 'More bulk actions' }).click();
	await page.getByRole('menuitem', { name: 'Move to another space…' }).click();
	const dlg = page.getByRole('dialog', { name: 'Move 2 items to another space' });
	await dlg.getByRole('combobox', { name: 'Space' }).selectOption({ label: 'Ops (OPS)' });
	const map = dlg.getByTestId('move-status-map');
	// Same name kept; no same name: the first status of the same category.
	await expect(map.getByRole('combobox', { name: 'Status in OPS for items in To Do' })).toHaveValue('st_todo');
	const testing = map.getByRole('combobox', { name: 'Status in OPS for items in Ready for Testing' });
	await expect(testing).toHaveValue('st_prog');
	await testing.selectOption({ label: 'QA' });
	await expect(dlg.getByTestId('move-type-map')).toBeVisible();
	await dlg.getByRole('button', { name: 'Move 2 items' }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Move 2 items to Ops?' });
	await expect(confirm).toContainText('start in the statuses you chose');
	await confirm.getByRole('button', { name: 'Move items' }).click();
	await expect(page.getByText('Moved to OPS: 2 items updated')).toBeVisible();
	const moved = await page.evaluate(() =>
		(window as unknown as { __mock: { st(s: string): { items: { title: string; statusId: string }[] } } }).__mock.st('sp_ops').items.map((i) => i.statusId).sort()
	);
	expect(moved).toEqual(['st_test', 'st_todo']);
});

test('PW-9 folded list groups stay folded after a reload, per grouping', async ({ page }) => {
	await page.goto(`/s/${SPACE}/list?group=status`);
	await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
	await page.getByRole('button', { name: 'Collapse To Do', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Expand To Do', exact: true })).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('row').filter({ hasText: 'APP-7' })).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('button', { name: 'Expand To Do', exact: true })).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('button', { name: 'Collapse In Progress', exact: true })).toBeVisible();
	await expect(page.getByRole('row').filter({ hasText: 'APP-7' })).toHaveCount(0);
	// Another grouping has its own folds.
	await page.goto(`/s/${SPACE}/list?group=type`);
	await expect(page.getByTestId('list-row').first()).toBeVisible();
	await expect(page.getByRole('button', { name: /^Expand / })).toHaveCount(0);
	// Unfolding is remembered too.
	await page.goto(`/s/${SPACE}/list?group=status`);
	await page.getByRole('button', { name: 'Expand To Do', exact: true }).click();
	await page.reload();
	await expect(page.getByRole('button', { name: 'Collapse To Do', exact: true })).toBeVisible();
	await expect(page.getByRole('row').filter({ hasText: 'APP-7' })).toHaveCount(1);
});
