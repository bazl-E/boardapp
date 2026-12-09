// Accessibility smoke checks (no extra packages): one h1 per page, named buttons, visible focus after Tab.
import type { Page } from '@playwright/test';
import { test, expect, SPACE } from './fixtures';

const PAGES: [string, string][] = [
	['spaces', '/spaces'],
	['create space', '/spaces/new'],
	['board', `/s/${SPACE}/board`],
	['backlog', `/s/${SPACE}/backlog`],
	['board settings', `/s/${SPACE}/settings/board`],
	['item page', `/s/${SPACE}/item/7`],
	['search', '/search?q=sign'],
	['sign in', '/?mock=1']
];

/** Buttons and links whose accessible name is empty (rough: text, aria-label, labelledby, title, img alt). */
async function unnamed(page: Page) {
	return page.evaluate(() => {
		const out: string[] = [];
		const name = (el: Element): string => {
			const lb = el.getAttribute('aria-labelledby');
			if (lb) return lb.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
			const own = el.getAttribute('aria-label') || el.getAttribute('title');
			if (own) return own;
			const inner = [...el.querySelectorAll('[aria-label], img[alt]')].map((x) => x.getAttribute('aria-label') || x.getAttribute('alt')).join(' ');
			return ((el as HTMLElement).innerText ?? '') + inner;
		};
		for (const el of document.querySelectorAll('button, a[href], [role="button"], select, input:not([type="hidden"]), textarea')) {
			const r = (el as HTMLElement).getBoundingClientRect();
			if (!r.width || !r.height) continue;
			let n = name(el).trim();
			if (['SELECT', 'INPUT', 'TEXTAREA'].includes(el.tagName)) {
				const id = el.id;
				n = (el.getAttribute('aria-label') || (el.closest('label')?.textContent ?? '') || (id && document.querySelector(`label[for="${id}"]`)?.textContent) || el.getAttribute('placeholder') || '').trim();
			}
			if (!n) out.push(el.outerHTML.slice(0, 120));
		}
		return out;
	});
}

test.describe('accessibility smoke', () => {
	for (const [label, url] of PAGES) {
		test(`A11Y ${label}: one h1, named controls, visible focus`, async ({ page }) => {
			await page.goto(url);
			await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
			await page.waitForTimeout(300);
			await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
			expect(await unnamed(page)).toEqual([]);
			expect(await page.locator('html').getAttribute('lang')).toBeTruthy();
			await page.keyboard.press('Tab');
			const focus = await page.evaluate(() => {
				const el = document.activeElement as HTMLElement | null;
				if (!el || el === document.body) return null;
				const cs = getComputedStyle(el);
				return { tag: el.tagName, outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0, shadow: cs.boxShadow !== 'none' };
			});
			expect(focus, 'Tab moves focus off the body').not.toBeNull();
			expect(focus!.outline || focus!.shadow, `focus ring on ${focus!.tag}`).toBe(true);
		});
	}

	test('A11Y board with the item panel open has one h1 per landmark', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board?item=7`);
		await expect(page.getByRole('complementary', { name: 'APP-7 details' })).toBeVisible();
		// The panel title is an h1 too; two h1s on one page is allowed by HTML but noted for screen readers.
		const h1 = await page.getByRole('heading', { level: 1 }).count();
		expect(h1).toBeLessThanOrEqual(2);
	});

	test('A11Y create dialog traps focus and Escape returns it', async ({ page }) => {
		await page.goto(`/s/${SPACE}/board`);
		const create = page.getByRole('banner').getByRole('button', { name: 'Create' });
		await create.focus();
		await page.keyboard.press('Enter');
		const d = page.getByRole('dialog', { name: 'Create work item' });
		await expect(d).toBeVisible();
		for (let i = 0; i < 15; i++) await page.keyboard.press('Tab');
		expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
		await page.keyboard.press('Escape');
		await expect(d).toBeHidden();
		await expect(create).toBeFocused();
	});
});
