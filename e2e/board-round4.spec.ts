// Round 4 board (mock): days-in-column dots, card covers, a board scoped by a saved filter.
import { expect, SPACE, test } from './fixtures';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('BR4-1 days-in-column dots and card covers are board settings, off by default', async ({ page }) => {
	await page.goto(`/s/${SPACE}/board`);
	await expect(page.getByRole('heading', { name: 'APP Sprint 1' })).toBeVisible();
	await expect(page.getByTestId('days-in-column')).toHaveCount(0);
	await expect(page.getByTestId('card-cover')).toHaveCount(0);

	await page.goto(`/s/${SPACE}/settings/board`);
	await page.getByTestId('opt-days-in-column').check();
	await page.getByTestId('opt-card-covers').check();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Board settings saved')).toBeVisible();

	// An image attachment on the first sprint item (the mock keeps attachments in memory, so no reload after this).
	await page.evaluate((png) => {
		const m = (window as unknown as { __mock: { st(sid: string): { items: { id: string; sprintId: string | null }[] }; attachments: { add(id: string, name: string, size: number, url?: string): unknown } } }).__mock;
		const it = m.st('sp_app').items.find((i) => i.sprintId === 'it_1')!;
		m.attachments.add(it.id, 'cover.png', 68, png);
	}, PNG);
	await page.locator('a[href="/s/APP/board"]').first().click();
	await expect(page.getByRole('heading', { name: 'APP Sprint 1' })).toBeVisible();

	const dots = page.getByTestId('days-in-column');
	await expect(dots.first()).toBeVisible({ timeout: 10_000 });
	expect(await dots.count()).toBeGreaterThan(3);
	await expect(dots.first()).toHaveAttribute('aria-label', /\d+ days? in this column/);
	await expect(page.getByTestId('card-cover')).toHaveCount(1, { timeout: 10_000 });
	await expect(page.getByTestId('card-cover')).toHaveAttribute('src', PNG);
});

test('BR4-2 create a board from a saved filter on the Filters page', async ({ page }) => {
	await page.goto('/filters');
	// Board filters (URL params) cannot be a board query; query filters can.
	await expect(page.getByRole('button', { name: 'Create board from High priority on the board' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Create board from My open bugs' }).click();
	await page.getByRole('dialog', { name: 'Create board from this filter' }).getByRole('button', { name: 'Open board settings' }).click();
	await expect(page).toHaveURL(/settings\/board\?fromFilter=F_seed1/);
	await expect(page.getByTestId('board-filter-source')).toContainText('My open bugs');
	await expect(page.getByTestId('board-saved-filter')).toHaveValue('F_seed1');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Board settings saved')).toBeVisible();
	await page.reload();
	await expect(page.getByTestId('board-filter-source')).toContainText('My open bugs');

	// Picking "None" keeps the query as a copy but drops the link to the filter.
	await page.getByTestId('board-saved-filter').selectOption('');
	await expect(page.getByTestId('board-filter-source')).toHaveCount(0);
});

test('BR4-3 the Filters page does not scroll sideways on a 375px phone', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 800 });
	await page.goto('/filters');
	await expect(page.getByRole('link', { name: 'My open bugs' })).toBeVisible();
	const widths = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
	expect(widths.doc).toBeLessThanOrEqual(widths.vw);
});
