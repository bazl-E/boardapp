// Wave 5 batch H (mock): bulk merge from the list and the backlog (row 110) and the onboarding cards (row 148).
import type { Page } from '@playwright/test';
import { expect, gotoBacklog, mockItem, row, seedWith, SID, SPACE, test } from './fixtures';

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Bulk actions' });

/** Changes the live mock state (the app reads it on the next request). */
async function mutate(page: Page, fn: string) {
	await page.evaluate(`(() => { const s = window.__mock.spaces.get('${SID}'); const by = (k) => s.items.find((x) => x.key === k); ${fn} })()`);
}
async function comments(page: Page, key: string): Promise<string[]> {
	return page.evaluate(
		([sid, k]) => {
			const s = (window as unknown as { __mock: { spaces: Map<string, { items: { key: string; id: string }[]; comments: Record<string, { body: string }[]> }> } }).__mock.spaces.get(sid!)!;
			const id = s.items.find((x) => x.key === k)!.id;
			return (s.comments[id] ?? []).map((c) => c.body);
		},
		[SID, key]
	);
}

test.describe('bulk merge', () => {
	test('MT-1 list: pick the item to keep, review every change, merge', async ({ page }) => {
		await page.goto(`/s/${SPACE}/list`);
		await expect(page.getByTestId('list-row').nth(3)).toBeVisible();
		// APP-22 has a sub-item (APP-23) and is blocked by APP-24: both move to the kept item.
		await mutate(page, `by('APP-23').parentId = by('APP-22').id; by('APP-22').blockedBy = [by('APP-24').id];`);
		for (const k of ['APP-19', 'APP-20', 'APP-22']) await page.getByRole('checkbox', { name: `Select ${k}` }).check();

		await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
		await page.getByRole('menuitem', { name: 'Merge…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Merge 3 items' });
		await expect(dlg.getByRole('radio').first()).toBeChecked();
		await dlg.getByRole('radio', { name: /APP-20/ }).check();
		await dlg.getByRole('button', { name: 'Review changes' }).click();

		const review = page.getByRole('dialog', { name: 'Review the merge' });
		await expect(review.getByText('2 items merge into APP-20 and close as duplicates of it; 1 sub-item moves; 1 link moves.')).toBeVisible();
		await expect(review.getByText('Gets labels: performance, frontend')).toBeVisible();
		await expect(review.getByText('Gets assignees: sam-ortiz')).toBeVisible();
		const changes = review.getByRole('list', { name: 'Merge changes' });
		await expect(changes.getByText('Sub-items moved: APP-23')).toBeVisible();
		await expect(changes.getByText('"Is blocked by" links moved: APP-24')).toBeVisible();
		await expect(changes.getByText('Closed as a duplicate of APP-20, with a comment linking there')).toHaveCount(2);
		// Nothing has changed yet.
		expect((await mockItem(page, 'APP-19')).state).toBe('OPEN');

		// Mock mode makes no network requests: record the steps the app sends to the mock route.
		await page.evaluate(() => {
			const m = (window as unknown as { __mock: { routes: Record<string, (i: { body: { step?: number } }) => unknown> }; __steps: number[] }).__mock;
			const w = window as unknown as { __steps: number[] };
			w.__steps = [];
			const route = m.routes['POST /spaces/:sid/merge']!;
			m.routes['POST /spaces/:sid/merge'] = (i) => (w.__steps.push(i.body.step ?? -1), route(i));
		});
		await review.getByRole('button', { name: 'Merge 2 items' }).click();
		await expect(page.getByText('Merged 2 items into APP-20')).toBeVisible();
		await expect(review).toBeHidden();
		// One request per step: the kept item, each merged item, the summary.
		expect(await page.evaluate(() => (window as unknown as { __steps: number[] }).__steps)).toEqual([0, 1, 2, 3]);

		const keep = await mockItem(page, 'APP-20');
		expect(keep.body).toContain('### Merged from APP-19: Slow board load with 500 items');
		expect(keep.body).toContain('### Merged from APP-22: Write the onboarding guide');
		expect(keep.labels.map((l: { name: string }) => l.name)).toEqual(expect.arrayContaining(['backend', 'performance', 'frontend']));
		expect(keep.assignees.map((a: { login: string }) => a.login)).toContain('sam-ortiz');
		expect(keep.blockedBy).toContain((await mockItem(page, 'APP-24')).id);
		expect((await mockItem(page, 'APP-23')).parentId).toBe(keep.id);
		for (const k of ['APP-19', 'APP-22']) {
			const it = await mockItem(page, k);
			expect(it.state).toBe('CLOSED');
			expect(it.stateReason).toBe('DUPLICATE');
			expect((await comments(page, k)).at(-1)).toMatch(/^Closed as a duplicate of APP-20 /);
		}
		expect((await mockItem(page, 'APP-22')).blockedBy).toEqual([]);
		const summary = (await comments(page, 'APP-20')).at(-1)!;
		expect(summary).toMatch(/^Merged 2 items into this one:/);
		expect(summary).toContain('- APP-19');
		await expect(bar(page)).toBeHidden();
	});

	test('MT-2b a read-only space offers no Merge', async ({ page }) => {
		await seedWith(page, `m.spaces.get('sp_app').permission = 'read';`);
		await gotoBacklog(page);
		await row(page, 'APP-22').click({ modifiers: ['ControlOrMeta'] });
		await row(page, 'APP-20').click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
		await expect(page.getByRole('menuitem', { name: 'Move to another space…' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'Merge…' })).toHaveCount(0);
	});

	test('MT-2 backlog: merge two items; Back returns to the choice', async ({ page }) => {
		await gotoBacklog(page);
		await row(page, 'APP-23').click({ modifiers: ['ControlOrMeta'] });
		await row(page, 'APP-24').click({ modifiers: ['ControlOrMeta'] });
		await bar(page).getByRole('button', { name: 'More bulk actions' }).click();
		await page.getByRole('menuitem', { name: 'Merge…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Merge 2 items' });
		await dlg.getByRole('button', { name: 'Review changes' }).click();
		const review = page.getByRole('dialog', { name: 'Review the merge' });
		await review.getByRole('button', { name: 'Back' }).click();
		await expect(page.getByRole('dialog', { name: 'Merge 2 items' })).toBeVisible();
		await page.getByRole('button', { name: 'Review changes' }).click();
		await page.getByRole('dialog', { name: 'Review the merge' }).getByRole('button', { name: 'Merge 1 item' }).click();
		await expect(page.getByText(/Merged 1 item into APP-2[34]/)).toBeVisible();
		const [a, b] = [await mockItem(page, 'APP-23'), await mockItem(page, 'APP-24')];
		expect([a.stateReason, b.stateReason].filter((r) => r === 'DUPLICATE')).toHaveLength(1);

	});
});

test.describe('onboarding cards', () => {
	const card = (page: Page) => page.getByTestId('tour-card');
	const optIn = (page: Page) => page.addInitScript(() => localStorage.setItem('boardapp:tour-test', '1'));

	test('MT-3 never starts by itself in a test run; replays from the profile menu', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		await expect(page.getByRole('region').first()).toBeVisible();
		await page.waitForTimeout(1200);
		await expect(card(page)).toHaveCount(0);

		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitem', { name: 'Take the tour' }).click();
		await expect(card(page)).toBeVisible();
		await expect(card(page)).toHaveAttribute('data-step', 'create');
	});

	test('MT-4 first visit: six cards with Next and Back, pointing at their targets; shown once', async ({ page }) => {
		await optIn(page);
		await page.goto(`/s/${SPACE}/board`);
		const dlg = page.getByRole('dialog', { name: 'Create work' });
		await expect(dlg).toBeVisible();
		await expect(dlg.getByText('1 of 6')).toBeVisible();
		await expect(dlg.getByRole('button', { name: 'Next' })).toBeFocused();
		await expect(dlg.getByRole('button', { name: 'Back' })).toHaveCount(0);

		// The spotlight sits on the Create button.
		const spot = await page.getByTestId('tour-spot').boundingBox();
		const create = await page.locator('[data-tour="create"]').boundingBox();
		expect(Math.abs(spot!.x + 4 - create!.x)).toBeLessThan(2);

		const seen: string[] = [];
		for (let i = 0; i < 5; i++) {
			seen.push((await card(page).getAttribute('data-step'))!);
			await card(page).getByRole('button', { name: 'Next' }).click();
		}
		seen.push((await card(page).getAttribute('data-step'))!);
		expect(seen).toEqual(['create', 'board', 'backlog', 'filters', 'item', 'shortcuts']);
		await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
		await card(page).getByRole('button', { name: 'Back' }).click();
		await expect(page.getByRole('dialog', { name: 'Item details' })).toBeVisible();
		await card(page).getByRole('button', { name: 'Next' }).click();
		await card(page).getByRole('button', { name: 'Done' }).click();
		await expect(card(page)).toHaveCount(0);

		await page.reload();
		await expect(page.getByRole('region').first()).toBeVisible();
		await page.waitForTimeout(1200);
		await expect(card(page)).toHaveCount(0);
	});

	test('MT-5 focus stays in the card; Escape skips; shortcuts wait while it shows', async ({ page }) => {
		await optIn(page);
		await page.goto(`/s/${SPACE}/board`);
		await expect(card(page)).toBeVisible();
		await card(page).getByRole('button', { name: 'Next' }).click();
		for (let i = 0; i < 6; i++) {
			await page.keyboard.press('Tab');
			expect(await card(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
		}
		await page.keyboard.press('Shift+Tab');
		expect(await card(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
		// "c" would open Create; the tour is a dialog, so single-key shortcuts wait.
		await page.keyboard.press('c');
		await expect(page.getByRole('dialog', { name: /Create/ })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(card(page)).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('boardapp:tour-seen'))).not.toBeNull();
	});

	test('MT-6 no tour at phone or tablet widths; reduced motion stops the spotlight slide', async ({ page }) => {
		await optIn(page);
		await page.setViewportSize({ width: 800, height: 900 });
		await page.goto(`/s/${SPACE}/board`);
		await page.waitForTimeout(1200);
		await expect(card(page)).toHaveCount(0);

		await page.setViewportSize({ width: 1440, height: 900 });
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitem', { name: 'Take the tour' }).click();
		await expect(card(page)).toBeVisible();
		const t = await page.getByTestId('tour-spot').evaluate((el) => getComputedStyle(el).transitionDuration);
		expect(t.split(',').every((d) => parseFloat(d) === 0)).toBe(true);
		expect(await card(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	});
});
