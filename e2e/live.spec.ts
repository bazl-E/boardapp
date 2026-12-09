// REV-04, REV-13, REV-21: changes made on github.com, live hints, preview errors.
import { test, expect, gotoBoard, card, panel, SID } from './fixtures';

type MockWin = {
	__mock: {
		spaces: Map<string, { space: { id: string }; items: { id: string; key: string; title: string }[] }>;
		routes: Record<string, (i: unknown) => unknown>;
		githubEdit(iid: string, patch: Record<string, unknown>): void;
		touch(s: unknown, it: unknown, by?: string): void;
		failNext: string | null;
		listCalls?: number;
		changesCalls: number;
	};
};

test.describe('live updates', () => {
	test('REV-04 an edit on github.com shows up without a reload (change poll)', async ({ page }) => {
		await gotoBoard(page);
		await page.evaluate(
			([sid]) => {
				const m = (window as unknown as MockWin).__mock;
				const it = m.spaces.get(sid!)!.items.find((x) => x.key === 'APP-7')!;
				m.githubEdit(it.id, { title: 'Changed on github.com' });
			},
			[SID]
		);
		// The poll runs every 30 s while visible and at once when the tab becomes visible again.
		await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
		await expect(card(page, 'APP-7')).toHaveAccessibleName(/Changed on github\.com/);
		expect(await page.evaluate(() => (window as unknown as MockWin).__mock.changesCalls)).toBeGreaterThan(0);
	});

	test('REV-13 a live hint refetches only the hinted item, not the whole list', async ({ page }) => {
		await gotoBoard(page);
		await page.evaluate(
			([sid]) => {
				const m = (window as unknown as MockWin).__mock;
				const orig = m.routes['GET /spaces/:sid/items']!;
				m.listCalls = 0;
				m.routes['GET /spaces/:sid/items'] = (i) => {
					m.listCalls!++;
					return orig(i);
				};
				const s = m.spaces.get(sid!)!;
				const it = s.items.find((x) => x.key === 'APP-9')!;
				it.title = 'Renamed by a teammate';
				m.touch(s, it, 'riya-k');
			},
			[SID]
		);
		await expect(card(page, 'APP-9')).toHaveAccessibleName(/Renamed by a teammate/);
		expect(await page.evaluate(() => (window as unknown as MockWin).__mock.listCalls)).toBe(0);
	});

	test('REV-21 a preview error is shown as text, not HTML', async ({ page }) => {
		await gotoBoard(page);
		await card(page, 'APP-7').click();
		const p = panel(page, 'APP-7');
		await expect(p.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await page.evaluate(() => {
			const m = (window as unknown as MockWin).__mock;
			m.routes['POST /markdown'] = () => {
				throw new Error('<b id="injected">bold</b>');
			};
		});
		await p.getByRole('tab', { name: 'Preview' }).first().click();
		await expect(p.getByRole('alert').filter({ hasText: 'Preview failed: <b id="injected">bold</b>' })).toBeVisible();
		await expect(page.locator('#injected')).toHaveCount(0);
	});
});
