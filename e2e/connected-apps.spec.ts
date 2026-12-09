// MCP: the Connected apps page (profile menu), in mock mode. The consent screen is server-rendered by the
// Worker and is covered by worker/test/mcp/oauth.test.ts (content, CSRF, frame-ancestors).
import { test, expect } from './fixtures';

test.describe('MCP connected apps', () => {
	test('MCP-UI-1 the profile menu opens Connected apps, which lists grants and the audit', async ({ page }) => {
		await page.goto('/spaces');
		await page.getByRole('button', { name: 'Your profile and settings' }).click();
		await page.getByRole('menuitem', { name: 'Connected apps' }).click();
		await expect(page).toHaveURL(/\/settings\/connected-apps/);
		await expect(page.getByRole('heading', { name: 'Connected apps', level: 1 })).toBeVisible();
		const grants = page.getByTestId('grants');
		await expect(grants.getByText('Claude Code')).toBeVisible();
		await expect(grants.getByText('Report helper')).toBeVisible();
		await expect(page.getByTestId('audit')).toContainText('update_item');
		await expect(page.getByTestId('audit')).toContainText('Asked first (no change)');
		await page.screenshot({ path: 'e2e/artifacts/connected-apps.png', fullPage: true });
	});

	test('MCP-UI-2 revoke asks first, then removes the connection from the list', async ({ page }) => {
		await page.goto('/settings/connected-apps');
		const grants = page.getByTestId('grants');
		const item = grants.getByRole('listitem').filter({ hasText: 'Claude Code' });
		await item.getByRole('button', { name: 'Revoke' }).click();
		await expect(item.getByText('Disconnect Claude Code?')).toBeVisible();
		await item.getByRole('button', { name: 'Revoke' }).click();
		await expect(page.getByText('Claude Code is disconnected')).toBeVisible();
		await expect(grants.getByText('Claude Code')).toBeHidden();
		await expect(page.getByText('Revoked (1)')).toBeVisible();
	});

	test('MCP-UI-3 works at phone width without horizontal page scroll', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await page.goto('/settings/connected-apps');
		await expect(page.getByTestId('grants')).toBeVisible();
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);
	});
});
