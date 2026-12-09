// Item view, round 3: create a branch, clone, archive, convert, votes and watchers, rank, extra fields.
import type { Page } from '@playwright/test';
import { test, expect, mockItem, seedWith, SPACE } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item view round 3', () => {
	test('IR-2 restricted workflow: the status menu offers only allowed moves', async ({ page }) => {
		await seedWith(
			page,
			`const s = m.spaces.get('sp_app'); s.config.workflow = { mode: 'restricted', transitions: [{ from: 'st_todo', to: 'st_prog' }], global: ['st_done'] };
			 Object.assign(s.items.find((x) => x.key === 'APP-9'), { statusId: 'st_todo', state: 'OPEN' });`
		);
		await openPage(page, 9);
		await page.getByRole('button', { name: /^Status: To Do, change status/ }).click();
		const menu = page.getByRole('menu');
		await expect(menu.getByRole('menuitem')).toHaveCount(2);
		await expect(menu.getByRole('menuitem', { name: 'In Progress' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'Done' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'In Review' })).toHaveCount(0);
	});

	test('IR-3 custom fields: edit and clear values in the More fields group', async ({ page }) => {
		await openPage(page, 9);
		const more = page.getByRole('complementary', { name: 'More fields' });
		await more.getByRole('textbox', { name: 'Environment' }).fill('staging');
		await more.getByRole('textbox', { name: 'Environment' }).press('Enter');
		await more.getByRole('combobox', { name: 'Team' }).selectOption({ label: 'Mobile' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).custom).toEqual({ F_env: 'staging', F_team: 'o_mobile' });
		await page.reload();
		await expect(more.getByRole('textbox', { name: 'Environment' })).toHaveValue('staging');
		await more.getByRole('combobox', { name: 'Team' }).selectOption({ label: 'None' });
		await expect.poll(async () => (await mockItem(page, 'APP-9')).custom).toEqual({ F_env: 'staging' });
	});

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
