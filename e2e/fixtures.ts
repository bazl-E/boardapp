// Shared fixtures and helpers for the mock-mode end-to-end tests.
// Selectors use roles, labels and accessible names, never CSS classes.
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export const SPACE = 'APP';
export const SID = 'sp_app';

type Fixtures = { errors: string[] };

/** Every test fails on console errors, uncaught page errors and 5xx responses. */
export const test = base.extend<Fixtures>({
	errors: [
		async ({ page }, use) => {
			const errors: string[] = [];
			page.on('console', (m) => {
				if (m.type() === 'error') errors.push(`console: ${m.text()}`);
			});
			page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
			// Native confirm/alert/prompt are blocked in some embedded browsers; the app must use its own dialog.
			page.on('dialog', (d) => {
				if (d.type() === 'beforeunload') return;
				errors.push(`native ${d.type()}(): ${d.message()}`);
				void d.dismiss();
			});
			page.on('response', (r) => {
				if (r.status() >= 500) errors.push(`${r.status()} on ${r.url()}`);
			});
			await use(errors);
			expect(errors, 'console errors, page errors or 5xx responses').toEqual([]);
		},
		{ auto: true }
	]
});
export { expect };

/** The app's own confirmation dialog (ConfirmDialog.svelte), found by its title. */
export function confirmDialog(page: Page, title: string | RegExp): Locator {
	return page.getByRole('alertdialog', { name: title });
}

export async function gotoBoard(page: Page, query = '') {
	await page.goto(`/s/${SPACE}/board${query}`);
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(column(page, 'To Do')).toBeVisible();
}

export async function gotoBacklog(page: Page, query = '') {
	await page.goto(`/s/${SPACE}/backlog${query}`);
	await expect(page.getByRole('heading', { level: 1, name: 'Backlog' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

/** A board column (a section labelled by its h2, whose name starts with the column name). */
/**
 * An open board column. The folded strip ("To Do, collapsed, 4 items") is left out on purpose: while a column
 * folds or unfolds, both exist for a moment, and a locator matching both would see two regions.
 */
export function column(page: Page, name: string): Locator {
	return page.getByRole('region', { name: new RegExp(`^${escape(name)} ?,(?! collapsed,)`) });
}

/** A board card by key. Its accessible name is "APP-7, title, type, ...". */
export function card(scope: Page | Locator, key: string): Locator {
	return scope.getByRole('link', { name: new RegExp(`^${escape(key)},`) });
}

/** A backlog row by key (its name is the row text: type, key, title...). */
export function row(scope: Page | Locator, key: string): Locator {
	return scope.getByRole('link', { name: new RegExp(`\\b${escape(key)}\\b`) });
}

/**
 * Opens a backlog row's right-click menu once the row has settled: no menu open and no move animation running on
 * the row (a right-click while a moved row still slides can land on its neighbour). Retries until the row's own
 * menu shows, then returns it.
 */
export async function openRowMenu(page: Page, key: string): Promise<Locator> {
	const menu = page.getByRole('menu', { name: `${key} actions` });
	await expect(async () => {
		if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 1000 });
		await expect.poll(() => row(page, key).evaluate((el) => el.closest('[data-row-id]')?.getAnimations({ subtree: true }).length ?? 0), { timeout: 2000 }).toBe(0);
		await row(page, key).click({ button: 'right' });
		await expect(menu).toBeVisible({ timeout: 1000 });
	}).toPass();
	return menu;
}

/** Keys of the cards visible on the board, or in one column, in order. */
export async function cardKeys(scope: Page | Locator): Promise<string[]> {
	const labels = await scope.locator('a[aria-label^="APP-"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
	return labels.map((l) => l.split(',')[0]!);
}

export function panel(page: Page, key: string): Locator {
	return page.getByRole('complementary', { name: `${key} details` });
}

/** Drag with real mouse events (svelte-dnd-action listens to mouse and pointer moves). */
export async function drag(page: Page, from: Locator, to: Locator, where: 'center' | 'top' | 'bottom' = 'center') {
	await from.scrollIntoViewIfNeeded();
	const a = (await from.boundingBox())!;
	await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
	await page.mouse.down();
	await page.mouse.move(a.x + a.width / 2 + 4, a.y + a.height / 2 + 4, { steps: 3 });
	const b = (await to.boundingBox())!;
	const y = where === 'top' ? b.y + 6 : where === 'bottom' ? b.y + b.height - 6 : b.y + b.height / 2;
	await page.mouse.move(b.x + b.width / 2, y, { steps: 20 });
	await page.waitForTimeout(150);
	await page.mouse.move(b.x + b.width / 2, y + 1, { steps: 2 });
	await page.mouse.up();
	await page.waitForTimeout(300);
}

/** Reads the in-memory mock server's state for a space (the mock is on window.__mock). */
export async function mockItem(page: Page, key: string) {
	return page.evaluate(
		([sid, k]) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { items: Record<string, unknown>[] }> } }).__mock;
			const it = m.spaces.get(sid!)!.items.find((x) => x.key === k);
			return it ? JSON.parse(JSON.stringify(it)) : null;
		},
		[SID, key]
	);
}

export async function mockConfig(page: Page) {
	return page.evaluate((sid) => {
		const m = (window as unknown as { __mock: { spaces: Map<string, { config: unknown; statuses: unknown; sprints: unknown }> } }).__mock;
		const s = m.spaces.get(sid)!;
		return JSON.parse(JSON.stringify({ config: s.config, statuses: s.statuses, sprints: s.sprints }));
	}, SID);
}

/**
 * Change the seed before the app loads: `fn` runs on the MockServer the moment the app creates it.
 * Only effective on a fresh tab (no saved mock snapshot in sessionStorage).
 */
export async function seedWith(page: Page, fn: string) {
	await page.addInitScript(`
		Object.defineProperty(window, '__mock', {
			configurable: true,
			set(m) { (function (m) { ${fn} })(m); Object.defineProperty(window, '__mock', { value: m, writable: true, configurable: true }); },
			get() { return undefined; }
		});
	`);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A built-in or custom quick filter in the toolbar's "Custom filters" dropdown (opens it when needed). */
export async function quickFilter(page: Page, name: string): Promise<Locator> {
	const d = page.getByRole('dialog', { name: 'Custom filters' });
	if (!(await d.isVisible())) await page.getByRole('button', { name: /^Custom filters/ }).click();
	return d.getByRole('checkbox', { name, exact: true });
}

/** The Filter popover (opens it when needed). */
export async function openFilter(page: Page): Promise<Locator> {
	const d = page.getByRole('dialog', { name: 'Filter', exact: true });
	if (!(await d.isVisible())) await page.getByRole('button', { name: 'Filter', exact: true }).click();
	return d;
}

/** Pick a grouping from the board's Group button. */
export async function groupBy(page: Page, label: string) {
	await page.getByRole('button', { name: 'Group', exact: true }).click();
	await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}
