// Every page scrolls inside its own content area; the window itself never scrolls (found in use: the Summary tab's
// screen-reader tables, absolutely positioned, stretched the whole page, so the sidebar scrolled away).
import { test, expect, SPACE } from './fixtures';

const PAGES = [
	'summary',
	'board',
	'backlog',
	'list',
	'releases',
	'components',
	'reports',
	'reports?view=dashboards',
	'archived',
	'attachments',
	'settings/details',
	'settings/board',
	'settings/workflow',
	'settings/fields',
	'settings/automation'
];

for (const p of PAGES) {
	test(`NS-1 /s/${SPACE}/${p} does not scroll the window`, async ({ page }) => {
		await page.goto(`/s/${SPACE}/${p}`);
		await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
		await page.waitForTimeout(500); // charts and lists settle
		const { doc, view } = await page.evaluate(() => ({ doc: document.scrollingElement!.scrollHeight, view: window.innerHeight }));
		expect(doc, `document height ${doc} > window ${view}`).toBeLessThanOrEqual(view + 1);
	});
}
