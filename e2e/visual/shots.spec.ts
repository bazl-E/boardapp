// UI review screenshots (not a test of behaviour). Skipped unless VISUAL=1, tagged @visual.
// VISUAL=1 SHOTS=before pnpm exec playwright test e2e/visual --grep @visual (or write before/after to e2e/artifacts/ui/RUN)
// Saves e2e/artifacts/ui/<SHOTS>/<screen>-<width>-<theme>.png for every screen, viewport and theme.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, SPACE } from '../fixtures';

// Run switch: VISUAL=1 (and SHOTS=before|after), or a file e2e/artifacts/ui/RUN holding "before" or "after".
const RUN = fileURLToPath(new URL('../artifacts/ui/RUN', import.meta.url));
const MARK = existsSync(RUN) ? readFileSync(RUN, 'utf8').trim() : '';
const ON = process.env.VISUAL === '1' || !!MARK;
const DIR = fileURLToPath(new URL(`../artifacts/ui/${process.env.SHOTS ?? (MARK || 'before')}/`, import.meta.url));
const PNG = fileURLToPath(new URL('../fixtures/media/large.png', import.meta.url));
const VIEWPORTS = [
	{ width: 1440, height: 900 },
	{ width: 1280, height: 800 },
	{ width: 1024, height: 768 },
	{ width: 375, height: 812 }
];

type Screen = { name: string; url: string; setup?: (page: Page) => Promise<void>; full?: boolean };
const S = `/s/${SPACE}`;
const settle = (page: Page) => page.waitForTimeout(400);

const SCREENS: Screen[] = [
	{ name: 'spaces', url: '/spaces' },
	{ name: 'create-space', url: '/spaces/new' },
	{ name: 'board', url: `${S}/board` },
	{ name: 'board-lanes', url: `${S}/board?lanes=assignee` },
	{
		name: 'board-many-columns',
		url: `${S}/board`,
		setup: async (page) => {
			// A long column list, set through the in-memory mock (the same boundary the app reads).
			await page.evaluate(() => {
				const m = (window as unknown as { __mock: { spaces: Map<string, { config: { boards: { columns: { name: string; statuses: string[]; min: null; max: null }[] }[] } }> } }).__mock;
				const b = m.spaces.get('sp_app')!.config.boards[0]!;
				for (let i = 1; i <= 6; i++) b.columns.push({ name: `Waiting for external review step ${i}`, statuses: [], min: null, max: null });
			});
			await page.reload();
		}
	},
	{ name: 'backlog', url: `${S}/backlog` },
	{ name: 'list', url: `${S}/list` },
	{ name: 'search-basic', url: '/search?q=sign' },
	{ name: 'search-query', url: `/search?mode=query&q=${encodeURIComponent(`space = ${SPACE} AND priority = High`)}` },
	{ name: 'for-you', url: '/for-you' },
	{ name: 'notifications', url: '/for-you', setup: async (page) => void (await page.getByRole('button', { name: /Notifications/ }).first().click()) },
	{ name: 'item-panel', url: `${S}/board?item=7` },
	{ name: 'item-page', url: `${S}/item/7`, full: true },
	{ name: 'create-dialog', url: `${S}/board`, setup: async (page) => void (await page.getByRole('button', { name: 'Create', exact: true }).first().click()) },
	{
		name: 'media-viewer',
		url: `${S}/item/12`,
		setup: async (page) => {
			await page.getByTestId('attach-input').setInputFiles(PNG);
			await page.getByTestId('attachment-list').getByRole('button', { name: 'Open large.png' }).click();
			await expect(page.getByTestId('media-viewer')).toBeVisible();
		}
	},
	...['details', 'board', 'workflow', 'priorities', 'labels', 'fields', 'automation', 'import'].map((p) => ({ name: `settings-${p}`, url: `${S}/settings/${p}`, full: true })),
	{ name: 'reports', url: `${S}/reports`, full: true },
	{ name: 'connected-apps', url: '/settings/apps', full: true },
	{ name: 'command-palette', url: `${S}/board`, setup: async (page) => void (await page.keyboard.press('ControlOrMeta+k')) },
	{ name: 'shortcuts', url: `${S}/board`, setup: async (page) => void (await page.keyboard.press('Shift+?')) },
	{ name: 'filters', url: '/filters' },
	{ name: 'releases', url: `${S}/releases` },
	{ name: 'components', url: `${S}/components` },
	{ name: 'space-menu', url: `${S}/board`, setup: async (page) => void (await page.getByRole('button', { name: 'Space actions' }).click()) }
];

test.describe('ui screenshots', { tag: '@visual' }, () => {
	test.skip(!ON, 'set VISUAL=1 to take UI review screenshots');
	for (const vp of VIEWPORTS) {
		for (const s of SCREENS) {
			test(`${s.name} ${vp.width}`, async ({ page }) => {
				test.setTimeout(60_000);
				await page.setViewportSize(vp);
				await page.goto(s.url);
				await page.waitForLoadState('networkidle');
				await settle(page);
				if (s.setup) await s.setup(page).catch((e) => console.warn(`${s.name}: setup failed: ${e}`));
				await settle(page);
				for (const theme of ['light', 'dark']) {
					await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
					await page.waitForTimeout(100);
					// A sideways page scroll is the most common break: record it in the file name.
					const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
					await page.screenshot({ path: `${DIR}${s.name}-${vp.width}-${theme}${wide ? '-HSCROLL' : ''}.png`, fullPage: !!s.full && vp.width < 400 });
				}
			});
		}
	}
});
