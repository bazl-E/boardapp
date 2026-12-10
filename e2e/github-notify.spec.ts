// Notifications about changes made directly on github.com: they arrive after the next changes check, and both the
// space toggle (space settings, Notifications) and the personal one (notification settings) turn them off. Mock mode.
import type { Page } from '@playwright/test';
import { expect, gotoBoard, SID, test } from './fixtures';

type MockWin = {
	__mock: {
		spaces: Map<string, { items: { id: string; key: string }[] }>;
		githubEdit(iid: string, patch: Record<string, unknown>, actor?: string): void;
		changesCalls: number;
		notes: { state: { items: { summary: string }[] } };
	};
};

/** A teammate edits APP-8 (assigned to you) on github.com, then the board's changes check runs. */
async function editOnGithub(page: Page, patch: Record<string, unknown>) {
	const before = await page.evaluate(() => (window as unknown as MockWin).__mock.changesCalls);
	await page.evaluate(
		([sid, p]) => {
			const m = (window as unknown as MockWin).__mock;
			const it = m.spaces.get(sid as string)!.items.find((x) => x.key === 'APP-8')!;
			m.githubEdit(it.id, p as Record<string, unknown>, 'riya-k');
		},
		[SID, patch] as const
	);
	// The poll runs every 30 s while visible and at once when the tab becomes visible again.
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect.poll(() => page.evaluate(() => (window as unknown as MockWin).__mock.changesCalls)).toBeGreaterThan(before);
}

const summaries = (page: Page) => page.evaluate(() => (window as unknown as MockWin).__mock.notes.state.items.map((x) => x.summary));

test.describe('github.com changes notify', () => {
	test('GN-1 a rename and a comment made on github.com reach the inbox after the next check', async ({ page }) => {
		await gotoBoard(page);
		const bell = page.getByRole('button', { name: /^Notifications/ });
		await expect(bell).toHaveAccessibleName('Notifications, 3 unread');
		await editOnGithub(page, { title: 'Renamed on github.com', comment: 'Ping @alex-dev, can you look?' });
		await expect(bell).toHaveAccessibleName('Notifications, 5 unread');
		await bell.click();
		const menu = page.getByRole('menu');
		await expect(menu.getByText('renamed APP-8 to Renamed on github.com')).toBeVisible();
		await expect(menu.getByText('mentioned you in a comment on APP-8')).toBeVisible();
		// The next check does not send them again.
		await page.keyboard.press('Escape');
		await editOnGithub(page, {});
		expect((await summaries(page)).filter((s) => s.includes('APP-8 to Renamed'))).toHaveLength(1);
	});

	test('GN-2 the space toggle: an admin turns github.com changes off, and they stay quiet', async ({ page }) => {
		await page.goto('/s/APP/settings/notifications');
		const toggle = page.getByRole('checkbox', { name: /^Notify about changes made on github\.com/ });
		await expect(toggle).toBeChecked();
		await toggle.uncheck();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Notification rules saved')).toBeVisible();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: /^Notify about changes made on github\.com/ })).not.toBeChecked();

		await gotoBoard(page);
		await editOnGithub(page, { title: 'Quiet rename' });
		expect((await summaries(page)).some((s) => s.includes('Quiet rename'))).toBe(false);
		await expect(page.getByRole('button', { name: /^Notifications/ })).toHaveAccessibleName('Notifications, 3 unread');
	});

	test('GN-3 the personal toggle: changes made on github.com stop reaching me, the setting survives a reload', async ({ page }) => {
		await page.goto('/settings/notifications');
		const toggle = page.getByRole('checkbox', { name: /^Changes made on github\.com/ });
		await expect(toggle).toBeChecked();
		await toggle.uncheck();
		await expect(page.getByText('Saving…')).toBeHidden();
		await page.reload();
		await expect(page.getByRole('checkbox', { name: /^Changes made on github\.com/ })).not.toBeChecked();

		await gotoBoard(page);
		await editOnGithub(page, { title: 'Not for me', comment: '@alex-dev see this' });
		expect((await summaries(page)).some((s) => s.includes('APP-8'))).toBe(true); // only the seeded APP-8 row
		expect((await summaries(page)).some((s) => s.includes('Not for me') || s.includes('mentioned you in a comment on APP-8'))).toBe(false);
	});
});
