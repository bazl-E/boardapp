// Round 4 list view (mock): manual rank by keyboard and by dragging rows, bulk move to another space.
import { expect, SPACE, test } from './fixtures';

const keys = (page: import('@playwright/test').Page) => page.getByTestId('list-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-key')));

test('LR-1 Alt+Down ranks a row; sorting turns manual rank off', async ({ page }) => {
	await page.goto(`/s/${SPACE}/list`);
	await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
	await expect(page.getByTestId('rank-hint')).toBeVisible();
	const before = await keys(page);
	await page.locator('[data-pos="0:0"]').focus();
	await page.keyboard.press('Alt+ArrowDown');
	await expect(page.getByText(`${before[0]} moved down`)).toBeVisible();
	await expect.poll(() => keys(page)).toEqual([before[1], before[0], ...before.slice(2)]);
	// Focus stays on the moved row.
	await expect(page.locator(`[data-cell$=":key"]:focus`)).toContainText(before[0]!);

	await page.getByRole('button', { name: 'Key', exact: true }).click();
	await expect(page.getByTestId('rank-hint')).toHaveCount(0);
	await expect(page.getByTestId('list-row').first()).toHaveAttribute('draggable', 'false');
});

test('LR-2 drag a row to the top', async ({ page }) => {
	await page.goto(`/s/${SPACE}/list`);
	await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
	const before = await keys(page);
	await page.getByTestId('list-row').nth(2).dragTo(page.getByTestId('list-row').nth(0));
	await expect.poll(() => keys(page)).toEqual([before[2], before[0], before[1], ...before.slice(3)]);
});

test('LR-3 bulk move to another space lists what moves and asks first', async ({ page }) => {
	await page.goto(`/s/${SPACE}/list`);
	await expect(page.getByTestId('list-row').first()).toBeVisible();
	await page.evaluate(() => {
		const m = (window as unknown as { __mock: { routes: Record<string, (i: unknown) => unknown> } }).__mock;
		m.routes['POST /spaces']!({ params: {}, query: {}, body: { key: 'OPS', name: 'Ops', owner: 'acme', repoIds: ['R_web', 'R_docs'], template: 'kanban', spaceId: 'sp_ops' } });
	});
	const [k1, k2] = await keys(page);
	await page.getByRole('checkbox', { name: `Select ${k1}`, exact: true }).check();
	await page.getByRole('checkbox', { name: `Select ${k2}`, exact: true }).check();
	await page.getByRole('button', { name: 'More bulk actions' }).click();
	await page.getByRole('menuitem', { name: 'Move to another space…' }).click();

	const dlg = page.getByRole('dialog', { name: 'Move 2 items to another space' });
	await expect(dlg.getByRole('button', { name: 'Move 2 items' })).toBeDisabled();
	await dlg.getByRole('combobox', { name: 'Space' }).selectOption({ label: 'Ops (OPS)' });
	// acme/docs is read-only for this person, so only acme/web is offered.
	const repo = dlg.getByRole('combobox', { name: 'Repository' });
	await expect(repo.locator('option')).toHaveText(['acme/web']);
	await expect(dlg.getByRole('list', { name: 'Items to move' }).getByRole('listitem')).toHaveCount(2);

	await dlg.getByRole('button', { name: 'Move 2 items' }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Move 2 items to Ops?' });
	await expect(confirm).toContainText(`${k1} and ${k2} move to Ops (acme/web)`);
	await confirm.getByRole('button', { name: 'Move items' }).click();
	await expect(page.getByText('Moved to OPS: 2 items updated')).toBeVisible();
	await expect.poll(() => keys(page)).not.toContain(k1);
	expect(await keys(page)).not.toContain(k2);
	const moved = await page.evaluate(() => (window as unknown as { __mock: { st(s: string): { items: { key: string }[] } } }).__mock.st('sp_ops').items.map((i) => i.key));
	// OPS links two repos, so its keys name the repo.
	expect(moved).toEqual(['OPS-web-1', 'OPS-web-2']);
});
