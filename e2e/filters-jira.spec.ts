// Jira filters on the board, backlog and search: Reporter and "Reported by me", Created, Updated, Resolution,
// Watching, Story points. Field labels (type:*, component:*, flagged) never show as label chips.
// Seed facts used (app/src/lib/mock/seed.ts): reporter of APP-n is alex-dev (me), riya-k, sam-ortiz in turn from APP-1;
// created (20 - ((n - 1) % 7)) days ago; updated 2 hours ago when (n - 1) % 5 is 0; watching when n is even.
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, gotoBacklog, cardKeys, row, card, quickFilter, openFilter } from './fixtures';

const sorted = async (page: Page) => (await cardKeys(page)).sort();
const keys = (...n: number[]) => n.map((x) => `APP-${x}`).sort();
const filterMenu = async (page: Page) => {
	return openFilter(page);
};
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);

test.describe('Jira filters', () => {
	test('JF-1 "Reported by me" quick filter', async ({ page }) => {
		await gotoBoard(page);
		const b = await quickFilter(page, 'Reported by me');
		await b.click();
		await expect(b).toBeChecked();
		await expect.poll(() => sorted(page)).toEqual(keys(4, 7, 10, 13));
		await expect(page).toHaveURL(/rep=me/);
	});

	test('JF-2 Reporter in the Filter menu (multi-select)', async ({ page }) => {
		await gotoBoard(page);
		const m = await filterMenu(page);
		await m.getByRole('checkbox', { name: 'Reported by Riya Kapoor' }).check();
		await expect.poll(() => sorted(page)).toEqual(keys(5, 8, 11, 14));
		await m.getByRole('checkbox', { name: 'Reported by Sam Ortiz' }).check();
		await expect.poll(() => sorted(page)).toEqual(keys(5, 6, 8, 9, 11, 12, 14, 15));
		await expect(page.getByRole('button', { name: 'Filter', exact: true })).toContainText('Filter (1)');
	});

	test('JF-3 Created: custom range', async ({ page }) => {
		await gotoBoard(page);
		const m = await filterMenu(page);
		await m.getByLabel('Created from').fill(daysAgo(16));
		await m.getByLabel('Created from').dispatchEvent('change');
		await expect.poll(() => sorted(page)).toEqual(keys(5, 6, 7, 12, 13, 14));
		await expect(page).toHaveURL(new RegExp(`created=${daysAgo(16)}\\.\\.`));
		// Last 7 days: nothing in the seed is that new.
		await m.getByRole('checkbox', { name: 'Created: Last 7 days' }).check();
		await expect.poll(() => sorted(page)).toEqual([]);
		await m.getByRole('checkbox', { name: 'Created: Last 30 days' }).check();
		await expect.poll(() => (sorted(page))).toHaveLength(12);
	});

	test('JF-4 Updated: today', async ({ page }) => {
		await gotoBoard(page);
		const m = await filterMenu(page);
		await m.getByRole('checkbox', { name: 'Updated: Today' }).check();
		await expect.poll(() => sorted(page)).toEqual(keys(6, 11));
		await expect(page).toHaveURL(/updated=today/);
	});

	test('JF-5 Resolution', async ({ page }) => {
		await gotoBoard(page);
		const m = await filterMenu(page);
		await m.getByRole('checkbox', { name: 'Resolution: Done' }).check();
		await expect.poll(() => sorted(page)).toEqual(keys(4, 13));
		await m.getByRole('checkbox', { name: 'Resolution: Done' }).uncheck();
		await m.getByRole('checkbox', { name: "Resolution: Won't do" }).check();
		await expect.poll(() => sorted(page)).toEqual([]);
		await m.getByRole('checkbox', { name: 'Resolution: Unresolved' }).check();
		await expect.poll(() => sorted(page)).toHaveLength(10);
		await expect(page).toHaveURL(/res=wontDo%2Cunresolved|res=wontDo,unresolved/);
	});

	test('JF-6 Watching', async ({ page }) => {
		await gotoBoard(page);
		const m = await filterMenu(page);
		await m.getByRole('checkbox', { name: 'Watching: items I watch' }).check();
		await expect.poll(() => sorted(page)).toEqual(keys(4, 6, 8, 10, 12, 14));
		await expect(page).toHaveURL(/watch=1/);
	});

	test('JF-7 Story points: range and none', async ({ page }) => {
		await gotoBoard(page);
		let m = await filterMenu(page);
		await m.getByLabel('Story points min').fill('5');
		await m.getByLabel('Story points min').dispatchEvent('change');
		await expect.poll(() => sorted(page)).toEqual(keys(4, 8, 9));
		await m.getByLabel('Story points max').fill('5');
		await m.getByLabel('Story points max').dispatchEvent('change');
		await expect.poll(() => sorted(page)).toEqual(keys(4, 9));
		await expect(page).toHaveURL(/pts=5\.\.5/);
		// No estimate, on the backlog (APP-21 has none).
		await gotoBacklog(page);
		m = await filterMenu(page);
		await m.getByRole('checkbox', { name: 'Points: no estimate' }).check();
		const bl = page.getByRole('region', { name: 'Backlog' });
		await expect(row(bl, 'APP-21')).toBeVisible();
		await expect(row(bl, 'APP-22')).toHaveCount(0);
	});

	test('JF-8 the new filters survive a reload and Clear resets them', async ({ page }) => {
		await gotoBoard(page, '?rep=me&watch=1&res=done,unresolved&pts=1..5&updated=last30');
		await expect.poll(() => sorted(page)).toEqual(keys(4, 10));
		await page.reload();
		await expect.poll(() => sorted(page)).toEqual(keys(4, 10));
		await page.getByRole('button', { name: 'Clear filters' }).click();
		await expect.poll(() => sorted(page)).toHaveLength(12);
	});

	test('JF-9 search basic mode: Reported by me and the Filter menu', async ({ page }) => {
		await page.goto('/search?q=sign');
		const results = page.getByRole('list').last();
		await expect(results.getByText('APP-5', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Reported by me' }).click();
		await expect(results.getByText('APP-5', { exact: true })).toHaveCount(0);
		await expect(results.getByText('APP-4', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Filter', exact: true }).click();
		await page.getByRole('dialog', { name: 'Filter', exact: true }).getByRole('checkbox', { name: 'Resolution: Unresolved' }).check();
		await expect(results.getByText('APP-4', { exact: true })).toHaveCount(0);
		await expect(results.getByText('APP-1', { exact: true })).toBeVisible();
		await expect(page).toHaveURL(/q=sign/);
	});

	test('JF-10 field labels never show as label chips', async ({ page }) => {
		// APP-7 carries `flagged`, APP-4 `component:auth`; add `type:Bug` to APP-9 in the mock.
		await gotoBoard(page);
		await page.evaluate(() => {
			type It = { key: string; labels: { name: string; color: string }[] };
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: It[] }>; touch: (s: unknown, it: unknown, by: string) => void } }).__mock;
			const s = m.spaces.get('sp_app')!;
			const it = s.items.find((x) => x.key === 'APP-9')!;
			it.labels.push({ name: 'type:Bug', color: 'ff0000' }, { name: 'ux', color: '00ff00' });
			m.touch(s, it, 'riya-k');
		});
		// Card text sits in the card box next to the link (the link's parent).
		await expect(card(page, 'APP-9').locator('..').getByText('ux', { exact: true })).toBeVisible();
		for (const k of ['APP-4', 'APP-7', 'APP-9']) {
			const c = card(page, k).locator('..');
			await expect(c.getByText(/^(flagged|component:|type:)/)).toHaveCount(0);
		}
		const m = await filterMenu(page);
		await expect(m.getByText(/^(flagged|component:auth|type:Bug)$/)).toHaveCount(0);
		await expect(m.getByText('frontend', { exact: true })).toBeVisible();
	});
});
