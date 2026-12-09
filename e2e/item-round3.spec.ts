// Item view, round 3: create a branch, clone, archive, convert, votes and watchers, rank, extra fields.
import type { Page } from '@playwright/test';
import { test, expect, mockItem } from './fixtures';
import { SPACE } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item view round 3', () => {
	test('IR-1 create a branch from a work item and copy its name', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openPage(page, 9);
		const dev = page.getByRole('complementary', { name: 'Development' });
		await dev.getByRole('button', { name: 'Create branch' }).click();
		const input = dev.getByRole('textbox', { name: /Branch name/ });
		await expect(input).toHaveValue(/^APP-9-[a-z0-9-]+$/);
		await input.fill('APP-9-try-branch');
		await dev.getByRole('button', { name: 'Create branch' }).click();
		await expect(dev.getByRole('link', { name: 'APP-9-try-branch' })).toBeVisible();
		await dev.getByRole('button', { name: 'Copy branch name APP-9-try-branch' }).click();
		await expect(page.getByText('Branch name copied')).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('APP-9-try-branch');
	});
});
