// Wave 5 motion pass (replica/wave5/motion.md): the sidebar, board column folds and backlog section folds animate
// with CSS transitions or Svelte transitions, reverse when clicked again mid-way, and are instant with reduced motion.
import type { Locator, Page } from '@playwright/test';
import { test, expect, gotoBacklog, gotoBoard } from './fixtures';

/** The open To Do column (its name is "To Do , 4 items, ..."), not the folded strip ("To Do, collapsed, ..."). */
const column = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name} ,`) });
const sidebar = (page: Page) => page.getByTestId('space-sidebar');
const width = (l: Locator) => l.evaluate((el) => Math.round(el.getBoundingClientRect().width));
/** Animations running on an element right now (Svelte transitions run as Web Animations, CSS ones as transitions). */
const running = (l: Locator) => l.evaluate((el) => el.getAnimations().filter((a) => a.playState === 'running').length);

/**
 * Presses a button the way a person does (pointerdown, then click) and reports, one frame later, how many
 * animations run on the elements matching `watch`. Done inside the page so the check does not race the animation.
 */
async function pressAndCount(page: Page, button: Locator, watch: string): Promise<number> {
	const handle = await button.elementHandle();
	return page.evaluate(
		async ([btn, sel]) => {
			const b = btn as HTMLElement;
			b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			b.click();
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			return [...document.querySelectorAll(sel as string)].reduce((n, el) => n + el.getAnimations().length, 0);
		},
		[handle, watch] as const
	);
}

test.describe('Reduced motion: folds and the sidebar change instantly', () => {
	test.beforeEach(async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
	});

	test('MO-1 sidebar collapse and expand', async ({ page }) => {
		await gotoBoard(page);
		expect(await width(sidebar(page))).toBe(240);
		await page.getByRole('button', { name: 'Collapse sidebar' }).click();
		// No waiting: the width is already the collapsed one and nothing is animating.
		expect(await width(sidebar(page))).toBe(56);
		expect(await running(sidebar(page))).toBe(0);
		await page.getByRole('button', { name: 'Expand sidebar' }).click();
		expect(await width(sidebar(page))).toBe(240);
		await expect(sidebar(page).getByText('Spaces', { exact: true })).toBeVisible();
	});

	test('MO-2 a board column folds to a strip and back', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Collapse To Do' }).click();
		expect(await page.getByRole('region', { name: /^To Do, collapsed/ }).count()).toBe(1);
		expect(await column(page, 'To Do').count()).toBe(0);
		await page.getByRole('button', { name: 'Expand To Do' }).click();
		expect(await column(page, 'To Do').count()).toBe(1);
		expect(await page.getByRole('region', { name: /^To Do, collapsed/ }).count()).toBe(0);
		await expect(column(page, 'To Do')).toBeVisible();
	});

	test('MO-3 a backlog section folds and unfolds', async ({ page }) => {
		await gotoBacklog(page);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		const fold = backlog.getByRole('button', { name: 'Collapse', exact: true });
		await fold.click();
		expect(await backlog.locator('[data-section-body]').count()).toBe(0);
		await expect(backlog.getByRole('button', { name: 'Expand', exact: true })).toHaveAttribute('aria-expanded', 'false');
		await backlog.getByRole('button', { name: 'Expand', exact: true }).click();
		expect(await backlog.locator('[data-section-body]').count()).toBe(1);
		expect(await running(backlog.locator('[data-section-body]'))).toBe(0);
	});
});

test.describe('With motion: the same changes animate', () => {
	test.beforeEach(async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'no-preference' });
	});

	test('MO-4 the sidebar width is a CSS transition and the main area follows it', async ({ page }) => {
		await gotoBoard(page);
		const s = sidebar(page);
		const css = await s.evaluate((el) => {
			const cs = getComputedStyle(el);
			return { property: cs.transitionProperty, duration: cs.transitionDuration };
		});
		expect(css.property).toContain('width');
		expect(parseFloat(css.duration)).toBeGreaterThanOrEqual(0.15);
		expect(parseFloat(css.duration)).toBeLessThanOrEqual(0.3);
		await page.getByRole('button', { name: 'Collapse sidebar' }).click();
		await expect.poll(() => width(s)).toBe(56);
		await page.getByRole('button', { name: 'Expand sidebar' }).click();
		await expect.poll(() => width(s)).toBe(240);
	});

	test('MO-5 a board column fold and a backlog fold run an animation, and a second click reverses it', async ({ page }) => {
		await gotoBoard(page);
		expect(await pressAndCount(page, page.getByRole('button', { name: 'Collapse To Do' }), '#board-columns > section')).toBeGreaterThan(0);
		// A second press mid-way: the strip goes back and the column comes back.
		await page.getByRole('button', { name: 'Expand To Do' }).click();
		await expect(column(page, 'To Do')).toBeVisible();
		await expect(page.getByRole('region', { name: /^To Do, collapsed/ })).toHaveCount(0);
		await expect.poll(() => running(column(page, 'To Do'))).toBe(0);

		await gotoBacklog(page);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		expect(await pressAndCount(page, backlog.getByRole('button', { name: 'Collapse', exact: true }), '[aria-labelledby="h-backlog"] [data-section-body]')).toBeGreaterThan(0);
		await expect(backlog.locator('[data-section-body]')).toHaveCount(0);
		await backlog.getByRole('button', { name: 'Expand', exact: true }).click();
		await expect(backlog.locator('[data-section-body]')).toHaveCount(1);
	});

	test('MO-6 folds restored on page load do not animate', async ({ page }) => {
		await gotoBacklog(page);
		const backlog = page.getByRole('region', { name: 'Backlog' });
		// Nothing runs on the section bodies after the page and its data loaded.
		expect(await running(backlog.locator('[data-section-body]'))).toBe(0);
	});
});
