// Item view features: flag with a comment, comment reactions, "relates to" links, move to another repository,
// due date, delete (admin).
import type { Page } from '@playwright/test';
import { test, expect, mockItem, SPACE, SID } from './fixtures';

async function openPage(page: Page, n: number) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
}

test.describe('item view features', () => {
	test('IV-1 flag with a comment: the label is set and the comment posted', async ({ page }) => {
		await openPage(page, 9);
		await page.getByRole('toolbar', { name: 'Work item actions' }).getByRole('button', { name: 'Flag', exact: true }).click();
		const dlg = page.getByRole('dialog', { name: 'Add a flag to APP-9' });
		await dlg.getByRole('textbox', { name: 'Flag comment' }).fill('Waiting on the design review');
		await dlg.getByRole('button', { name: 'Add flag' }).click();
		await expect(dlg).toBeHidden();
		await expect(page.getByText('Flagged', { exact: true })).toBeVisible();
		await expect(page.getByRole('listitem').filter({ hasText: 'Waiting on the design review' })).toContainText('Flag added');
		await expect.poll(async () => (await mockItem(page, 'APP-9')).labels.map((l: { name: string }) => l.name)).toContain('flagged');
		// Cancel leaves the item unflagged.
		await page.getByRole('toolbar', { name: 'Work item actions' }).getByRole('button', { name: 'Remove flag' }).click();
		await expect.poll(async () => (await mockItem(page, 'APP-9')).labels.map((l: { name: string }) => l.name)).not.toContain('flagged');
		await page.getByRole('toolbar', { name: 'Work item actions' }).getByRole('button', { name: 'Flag', exact: true }).click();
		await page.getByRole('dialog', { name: 'Add a flag to APP-9' }).getByRole('button', { name: 'Cancel' }).click();
		await expect(page.getByText('Flagged', { exact: true })).toBeHidden();
	});

	test('IV-2 react to a comment', async ({ page }) => {
		await openPage(page, 7);
		await page.getByRole('textbox', { name: 'New comment' }).fill('Reaction target');
		await page.getByRole('button', { name: 'Comment', exact: true }).click();
		const c = page.getByRole('listitem').filter({ hasText: 'Reaction target' });
		await c.getByRole('button', { name: 'Add a reaction' }).click();
		await page.getByRole('menuitem', { name: 'React with rocket' }).click();
		// Your own reaction is pressed; a second click removes it (like GitHub, one of a kind per person).
		const chip = c.getByRole('button', { name: /^🚀 1, remove your rocket/ });
		await expect(chip).toBeVisible();
		await expect(chip).toHaveAttribute('aria-pressed', 'true');
		await c.getByRole('button', { name: 'Add a reaction' }).click();
		await page.getByRole('menuitem', { name: 'React with heart' }).click();
		await expect(c.getByRole('button', { name: /^❤️ 1, remove your heart/ })).toBeVisible();
		await chip.click();
		await expect(c.getByRole('button', { name: /^🚀/ })).toHaveCount(0);
		// Saved on the server.
		const saved = () => page.evaluate(() => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { comments: Record<string, { body: string; reactions?: Record<string, number> }[]> }> } }).__mock;
			for (const sp of m.spaces.values()) for (const list of Object.values(sp.comments)) for (const c of list) if (c.body === 'Reaction target') return c.reactions;
			return null;
		});
		await expect.poll(saved).toEqual({ HEART: 1 });
	});

	test('IV-3 link with "relates to" shows on both items', async ({ page }) => {
		await openPage(page, 7);
		await page.getByRole('button', { name: 'Add a link' }).click();
		await page.getByRole('menuitem', { name: 'Relates to…' }).click();
		await expect(page.getByText('This item relates to')).toBeVisible();
		await page.getByRole('textbox', { name: 'Search by key or title' }).fill('APP-12');
		await page.getByRole('button', { name: /^APP-12\b/ }).click();
		const links = page.getByRole('heading', { name: 'Linked work items' }).locator('..');
		await expect(links.getByText('relates to')).toBeVisible();
		await expect(links.getByRole('link', { name: 'APP-12' })).toBeVisible();
		await openPage(page, 12);
		const back = page.getByRole('heading', { name: 'Linked work items' }).locator('..');
		await expect(back.getByRole('link', { name: 'APP-7' })).toBeVisible();
	});

	test('IV-4 move to another repository linked to the space', async ({ page }) => {
		await openPage(page, 12);
		// Link a second repository in the mock (the settings flow is covered elsewhere).
		await page.evaluate((sid) => {
			const m = (window as unknown as { __mock: { spaces: Map<string, { repos: unknown[] }>; snapshot(): string } }).__mock;
			m.spaces.get(sid)!.repos.push({ id: 'R_web', owner: 'acme', name: 'web', fullName: 'acme/web', private: true, viewerPermission: 'WRITE', hasIssueTypes: true });
			sessionStorage.setItem('boardapp-mock-db', m.snapshot());
		}, SID);
		await page.reload();
		await expect(page.getByRole('button', { name: /^(Watch|Watching)$/ })).toBeVisible();
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Move…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Move APP-12' });
		await expect(dlg.getByLabel('Move to repository')).toHaveValue('R_web');
		await dlg.getByRole('button', { name: 'Move', exact: true }).click();
		await expect(page.getByText(/Moved to acme\/web as APP-web-\d+/)).toBeVisible();
		await expect(page).toHaveURL(/\/s\/APP\/item\/web-\d+$/);
	});

	test('IV-5 move with one repository explains how to link another', async ({ page }) => {
		await openPage(page, 12);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Move…' }).click();
		const dlg = page.getByRole('dialog', { name: 'Move APP-12' });
		await expect(dlg).toContainText('This space has one repository');
		await expect(dlg.getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
	});

	test('IV-6 set and clear a due date', async ({ page }) => {
		await openPage(page, 7);
		const due = page.getByLabel('Due date');
		await due.fill('2027-01-15');
		await due.dispatchEvent('change');
		await expect.poll(async () => (await mockItem(page, 'APP-7')).dueDate).toBe('2027-01-15');
		await expect(due).toHaveValue('2027-01-15');
		await due.evaluate((el: HTMLInputElement) => {
			el.value = '';
			el.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await expect.poll(async () => (await mockItem(page, 'APP-7')).dueDate).toBeNull();
	});

	test('IV-8 Development panel lists linked pull requests with their state, and branches', async ({ page }) => {
		await openPage(page, 7);
		const dev = page.getByRole('complementary', { name: 'Development' });
		await expect(dev).toContainText('2 pull requests');
		const prs = dev.getByRole('list', { name: 'Pull requests' }).getByRole('listitem');
		await expect(prs).toHaveCount(2);
		await expect(prs.nth(0)).toContainText('Merged');
		await expect(prs.nth(0)).toContainText('closes this item when merged');
		await expect(prs.nth(0).getByRole('link', { name: '#41 Refresh the token before it expires' })).toHaveAttribute('href', /\/pull\/41$/);
		await expect(prs.nth(1)).toContainText('Open');
		await expect(dev.getByRole('list', { name: 'Branches' }).getByRole('link', { name: 'fix/APP-7-token-refresh' })).toHaveAttribute('href', /\/tree\/fix\/APP-7-token-refresh$/);
		// An item with nothing linked says how to link one.
		await openPage(page, 12);
		await expect(page.getByRole('complementary', { name: 'Development' })).toContainText('No pull requests or branches yet');
	});

	test('IV-7 delete a work item (admin)', async ({ page }) => {
		await openPage(page, 12);
		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
		// Wave 5: delete asks for the word delete (with Archive instead) rather than a plain confirm.
		const dlg = page.getByRole('dialog', { name: 'Delete APP-12?' });
		await dlg.getByRole('textbox', { name: /Type delete to confirm/ }).fill('delete');
		await dlg.getByRole('button', { name: 'Delete', exact: true }).click();
		await expect(page.getByText('APP-12 deleted')).toBeVisible();
		await expect.poll(() => mockItem(page, 'APP-12')).toBeNull();
	});
});
