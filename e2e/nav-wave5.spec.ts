// Wave 5 batch E (navigation part) on the mock, signed in as alex-dev (admin of APP, "App platform").
// Search dropdown (rows 121, 122), Recent and Starred menus and stars (130, 131), default filters (127), filter
// description and sharing (126), For you tabs (129), space menu and share dialog (50, 51), default tab, tab names and
// the Archived items and Attachments tabs (48, 49). The filter popover, motion and 404 parts are in nav-wave5-filters.spec.ts.
import type { Page } from '@playwright/test';
import { test, expect, gotoBoard, SPACE } from './fixtures';

async function openItem(page: Page, n: number, title: string) {
	await page.goto(`/s/${SPACE}/item/${n}`);
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Client-side navigation (keeps the mock's in-memory state without a reload). */
async function clientGo(page: Page, href: string) {
	await page.evaluate((h) => {
		const a = document.createElement('a');
		a.href = h;
		document.body.append(a);
		a.click();
	}, href);
}

test.describe('Top bar search, Recent and Starred', () => {
	test('NAV-1 the search box shows recent items when empty, live results while typing, and a query link', async ({ page }) => {
		await openItem(page, 7, 'Redirect loop after the token expires');
		const box = page.getByRole('combobox', { name: 'Search work items' });
		await box.click();
		const list = page.getByRole('listbox', { name: 'Search suggestions' });
		await expect(list.getByText('Recently viewed')).toBeVisible();
		await expect(list.getByRole('option', { name: /APP-7/ })).toBeVisible();

		// Items the space already loaded answer at once; the server fills in after a short pause.
		await box.fill('rank items');
		await expect(list.getByRole('option', { name: /APP-9 Rank items in the backlog/ })).toBeVisible();
		await expect(list.getByRole('option', { name: 'See all results for "rank items"' })).toBeVisible();

		// Arrow keys move through the options; Enter opens the active one.
		await box.press('ArrowDown');
		const first = list.getByRole('option', { name: /APP-9 Rank items in the backlog/ });
		await expect(first).toHaveAttribute('aria-selected', 'true');
		// The server's results arrive in the meantime: the picked option stays picked.
		await page.waitForTimeout(700);
		await expect(first).toHaveAttribute('aria-selected', 'true');
		await box.press('Enter');
		await expect(page).toHaveURL(/\/s\/APP\/item\/9$/);

		await box.click();
		await box.fill('status = Done');
		await page.getByRole('option', { name: 'Search with a query' }).click();
		await expect(page).toHaveURL(/\/search\?mode=query&q=status/);
	});

	test('NAV-2 Recent lists viewed items under Today, and links to the Viewed tab', async ({ page }) => {
		await openItem(page, 7, 'Redirect loop after the token expires');
		await openItem(page, 9, 'Rank items in the backlog');
		await page.getByRole('button', { name: 'Recent', exact: true }).click();
		const menu = page.getByRole('menu');
		await expect(menu.getByText('Today')).toBeVisible();
		await expect(menu.getByRole('menuitem').first()).toContainText('APP-9');
		await expect(menu.getByRole('menuitem', { name: /APP-7/ })).toBeVisible();
		await menu.getByRole('menuitem', { name: 'View all recent items' }).click();
		await expect(page.getByRole('tab', { name: 'Viewed' })).toHaveAttribute('aria-selected', 'true');
		await expect(page.getByRole('list', { name: 'Recently viewed' })).toContainText('APP-9');
	});

	test('NAV-3 star a space and an item; both show in the Starred menu and on For you', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Star space' }).click();
		await expect(page.getByRole('button', { name: 'Remove star from space' })).toHaveAttribute('aria-pressed', 'true');
		await page.getByRole('button', { name: 'Starred', exact: true }).click();
		await expect(page.getByRole('menu').getByRole('menuitem', { name: 'App platform' })).toBeVisible();
		await page.keyboard.press('Escape');
		// The button turns on at once; wait until the mock has the star before reloading.
		await expect.poll(() => page.evaluate(() => (window as unknown as { __mock: { st(s: string): { myStars?: unknown[] } } }).__mock.st('sp_app').myStars?.length ?? 0)).toBe(1);

		await openItem(page, 7, 'Redirect loop after the token expires');
		await page.getByRole('button', { name: 'Star APP-7' }).click();
		await expect(page.getByRole('button', { name: 'Remove star from APP-7' })).toHaveAttribute('aria-pressed', 'true');

		await page.getByRole('button', { name: 'Starred', exact: true }).click();
		const menu = page.getByRole('menu');
		await expect(menu.getByRole('menuitem', { name: 'App platform' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: /APP-7 Redirect loop/ })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'My open bugs' })).toBeVisible();
		await menu.getByRole('menuitem', { name: /APP-7/ }).click();
		await expect(page).toHaveURL(/\/s\/APP\/item\/7$/);

		// Stars survive a reload (D1 in production, the session snapshot in the mock); unstar from For you.
		await page.goto('/for-you?tab=starred');
		await expect(page.getByRole('list', { name: 'Starred spaces' })).toContainText('App platform');
		await page.getByRole('button', { name: 'Remove star from APP-7' }).click();
		await expect(page.getByText('No starred work items.')).toBeVisible();
	});
});

test.describe('Filters', () => {
	test('NAV-4 default filters on the Filters and Search pages', async ({ page }) => {
		await page.goto('/filters');
		const defaults = page.getByRole('list', { name: 'Default filters' });
		for (const n of ['My open work', 'Reported by me', 'All work', 'Open work', 'Done work', 'Created recently', 'Resolved recently', 'Updated recently'])
			await expect(defaults.getByRole('link', { name: n, exact: true })).toBeVisible();
		await defaults.getByRole('link', { name: 'Reported by me' }).click();
		await expect(page).toHaveURL(/\/search\?mode=query&q=reporter/);
		await expect(page.getByRole('link', { name: /APP-\d+/ }).first()).toBeVisible();

		await page.getByRole('button', { name: 'Default filters' }).click();
		await page.getByRole('menuitem', { name: 'Done work' }).click();
		await expect(page).toHaveURL(/q=statusCategory%20%3D%20Done/);
	});

	test('NAV-5 save a filter with a description, viewers and editors; a filter shared as view only cannot be changed', async ({ page }) => {
		await page.goto(`/search?mode=query&q=${encodeURIComponent('type = Bug')}`);
		await page.getByRole('button', { name: 'Save as filter' }).click();
		const dlg = page.getByRole('dialog', { name: 'Save filter' });
		await dlg.getByRole('textbox', { name: 'Name' }).fill('Bugs to triage');
		await dlg.getByRole('textbox', { name: /Description/ }).fill('Looked at every Monday');
		await dlg.getByRole('textbox', { name: 'Viewers (can run it)' }).fill('riya-k');
		await dlg.getByRole('textbox', { name: 'Viewers (can run it)' }).press('Enter');
		await dlg.getByRole('textbox', { name: 'Editors (can also change it)' }).fill('@sam-ortiz');
		await dlg.getByRole('textbox', { name: 'Editors (can also change it)' }).press(',');
		await expect(dlg.getByRole('button', { name: 'Remove sam-ortiz from Editors (can also change it)' })).toBeVisible();
		await dlg.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('Saved "Bugs to triage"')).toBeVisible();

		// Someone else's filter shared with alex-dev as a viewer.
		await page.evaluate(() => {
			const m = (window as unknown as { __mock: { filters: object[] } }).__mock;
			m.filters.push({ id: 'F_team', name: 'Team triage', query: 'priority = High', spaceId: null, starred: false, owner: 'riya-k' });
		});
		await clientGo(page, '/filters');
		const row = page.getByRole('row', { name: /Bugs to triage/ });
		await expect(row).toContainText('Looked at every Monday');
		await expect(row).toContainText('Shared with 2 people');
		await row.getByRole('button', { name: 'Details of Bugs to triage' }).click();
		const details = page.getByRole('dialog', { name: 'Filter details' });
		await expect(details.getByText('@riya-k')).toBeVisible();
		await details.getByRole('button', { name: 'Remove riya-k from Viewers (can run it)' }).click();
		await details.getByRole('textbox', { name: 'Description' }).fill('Mondays and Thursdays');
		await details.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('Filter details saved')).toBeVisible();
		await expect(row).toContainText('Mondays and Thursdays');
		await expect(row).toContainText('Shared with 1 person');

		const team = page.getByRole('row', { name: /Team triage/ });
		await expect(team).toContainText('Shared by @riya-k · you can view');
		await expect(team.getByRole('button', { name: 'Rename Team triage' })).toHaveCount(0);
		await expect(team.getByRole('button', { name: 'Delete Team triage' })).toHaveCount(0);
		await expect(team.getByRole('button', { name: 'Copy Team triage' })).toBeVisible();
	});
});

test.describe('For you and spaces', () => {
	test('NAV-6 For you opens on Worked on, and the tabs follow the URL and the arrow keys', async ({ page }) => {
		await page.goto('/for-you');
		await expect(page.getByRole('tab', { name: 'Worked on' })).toHaveAttribute('aria-selected', 'true');
		await expect(page.getByRole('list', { name: 'Worked on' })).toContainText('APP-1');
		await page.getByRole('tab', { name: 'Worked on' }).press('ArrowRight');
		await expect(page).toHaveURL(/tab=viewed/);
		await expect(page.getByRole('tab', { name: 'Viewed' })).toBeFocused();
	});

	test('NAV-7 the share dialog lists who has access and links to GitHub', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Share space' }).click();
		const dlg = page.getByRole('dialog', { name: 'Share App platform' });
		await expect(dlg.getByRole('textbox', { name: 'Space link' })).toHaveValue(/\/s\/APP$/);
		const people = dlg.getByRole('list', { name: 'People with access' });
		await expect(people.getByRole('listitem').filter({ hasText: 'riya-k' })).toContainText('Can edit');
		await expect(people.getByRole('listitem').filter({ hasText: 'jo-review' })).toContainText('Can view');
		await dlg.getByRole('searchbox', { name: 'Find a person with access' }).fill('sam');
		await expect(people.getByRole('listitem')).toHaveCount(1);
		await expect(dlg.getByRole('link', { name: 'acme/app' })).toHaveAttribute('href', 'https://github.com/acme/app/settings/access');
	});

	test('NAV-8 the space menu stars, shares, changes the colour and links to template and removal', async ({ page }) => {
		await gotoBoard(page);
		await page.getByRole('button', { name: 'Space actions' }).click();
		const menu = page.getByRole('menu');
		for (const n of ['Star space', 'Share and access', 'Manage access on GitHub', 'Save as template', 'Remove space']) await expect(menu.getByRole('menuitem', { name: n })).toBeVisible();
		await menu.getByRole('menuitemradio', { name: 'Colour teal' }).click();
		await expect(page.getByText('Space colour changed')).toBeVisible();
		await page.getByRole('button', { name: 'Space actions' }).click();
		await expect(page.getByRole('menuitemradio', { name: 'Colour teal' })).toHaveAttribute('aria-checked', 'true');
		await page.getByRole('menuitem', { name: 'Star space' }).click();
		await expect(page.getByRole('button', { name: 'Remove star from space' })).toBeVisible();
	});

	test('NAV-9 tabs: rename, choose the default, add Archived items and Attachments', async ({ page }) => {
		await page.goto(`/s/${SPACE}/settings/details`);
		await expect(page.getByRole('heading', { level: 1, name: 'Details' })).toBeVisible();
		await page.getByRole('button', { name: 'Add the Archived items tab' }).click();
		await page.getByRole('button', { name: 'Add the Attachments tab' }).click();
		await page.getByRole('textbox', { name: 'Name of the List tab' }).fill('Everything');
		await page.getByRole('radio', { name: 'Open the space on the List tab' }).check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByText('Space details saved')).toBeVisible();

		const nav = page.getByRole('navigation', { name: 'Space' });
		await expect(nav.getByRole('link', { name: 'Everything' })).toBeVisible();
		await expect(nav.getByRole('link', { name: 'Archived items' })).toBeVisible();

		// An archived item and an attachment show in their tabs.
		await page.evaluate(() => {
			const m = (window as unknown as { __mock: { st(s: string): { items: { id: string; archived?: boolean }[] }; attachments: { add(id: string, n: string, s: number): unknown } } }).__mock;
			m.st('sp_app').items.find((x) => x.id === 'I_5')!.archived = true;
			m.attachments.add('I_4', 'wireframe.png', 2048);
		});
		await nav.getByRole('link', { name: 'Archived items' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Archived items' })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Archived items' })).toContainText('APP-5');
		await nav.getByRole('link', { name: 'Attachments' }).click();
		const files = page.getByRole('list', { name: 'Attachments' });
		await expect(files.getByRole('listitem').filter({ hasText: 'wireframe.png' })).toContainText('APP-4');
		await page.getByRole('radio', { name: 'Videos' }).click();
		await expect(page.getByText('No attachment matches.')).toBeVisible();

		// The space opens on its default tab.
		await page.goto(`/s/${SPACE}`);
		await expect(page).toHaveURL(/\/s\/APP\/list$/);
	});
});
